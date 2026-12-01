import type { RbxCFrame, RbxColor3, RbxInstance, RbxPropertyValue, RbxVec3 } from "./types";

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

interface MiniXmlNode {
  tagName: string;
  attrs: Record<string, string>;
  text: string;
  children: MiniXmlNode[];
}

function parseMiniXml(xmlText: string): MiniXmlNode | null {
  const stack: MiniXmlNode[] = [];
  let root: MiniXmlNode | null = null;
  const tagRe = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z0-9_:-]+)([^>]*)>|([^<]+)/g;
  let match: RegExpExecArray | null;

  while ((match = tagRe.exec(xmlText)) !== null) {
    if (match[4] !== undefined) {
      if (stack.length > 0) {
        stack[stack.length - 1].text += decodeXmlEntities(match[4]);
      }
      continue;
    }
    const isClose = match[1] === "/";
    const tagName = match[2];
    const attrText = match[3] || "";
    const selfClose = !isClose && /\/\s*$/.test(attrText);

    if (isClose) {
      while (stack.length > 0) {
        const popped = stack.pop()!;
        if (popped.tagName === tagName) break;
      }
      continue;
    }

    const attrs: Record<string, string> = {};
    for (const am of attrText.matchAll(/([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g)) {
      attrs[am[1]] = decodeXmlEntities(am[2]);
    }
    const node: MiniXmlNode = { tagName, attrs, text: "", children: [] };
    if (stack.length > 0) {
      stack[stack.length - 1].children.push(node);
    } else if (!root) {
      root = node;
    }
    if (!selfClose) {
      stack.push(node);
    }
  }

  return root;
}

function getChildNumber(el: MiniXmlNode, tag: string, fallback = 0): number {
  const ch = el.children.find((c) => c.tagName === tag);
  if (!ch) return fallback;
  const n = Number(ch.text.trim());
  return Number.isFinite(n) ? n : fallback;
}

function parseCFrameNode(el: MiniXmlNode): RbxCFrame {
  return {
    position: {
      x: getChildNumber(el, "X", 0),
      y: getChildNumber(el, "Y", 0),
      z: getChildNumber(el, "Z", 0),
    },
    rotation: [
      getChildNumber(el, "R00", 1),
      getChildNumber(el, "R01", 0),
      getChildNumber(el, "R02", 0),
      getChildNumber(el, "R10", 0),
      getChildNumber(el, "R11", 1),
      getChildNumber(el, "R12", 0),
      getChildNumber(el, "R20", 0),
      getChildNumber(el, "R21", 0),
      getChildNumber(el, "R22", 1),
    ],
  };
}

function parseColor3Node(el: MiniXmlNode): RbxColor3 {
  const packed = el.text.trim();
  if (/^\d+$/.test(packed)) {
    const u = Number(packed) >>> 0;
    return {
      r: ((u >>> 16) & 0xff) / 255,
      g: ((u >>> 8) & 0xff) / 255,
      b: (u & 0xff) / 255,
    };
  }
  return {
    r: getChildNumber(el, "R", 0.5),
    g: getChildNumber(el, "G", 0.5),
    b: getChildNumber(el, "B", 0.5),
  };
}

function parsePropValue(propEl: MiniXmlNode): {
  val: RbxPropertyValue;
  refId?: string;
} {
  const tag = propEl.tagName;
  const text = propEl.text.trim();

  switch (tag) {
    case "string":
    case "ProtectedString":
      return { val: text };
    case "Content": {
      const urlNode = propEl.children.find((c) => c.tagName === "url" || c.tagName === "uri");
      if (urlNode) return { val: urlNode.text.trim() };
      const nullNode = propEl.children.find((c) => c.tagName === "null");
      if (nullNode) return { val: null };
      return { val: text || null };
    }
    case "bool":
      return { val: text.toLowerCase() === "true" || text === "1" };
    case "int":
    case "int64":
    case "token":
    case "float":
    case "double": {
      const n = Number(text);
      return { val: Number.isFinite(n) ? n : 0 };
    }
    case "Vector3":
    case "Vector2": {
      const vec: RbxVec3 = {
        x: getChildNumber(propEl, "X", 0),
        y: getChildNumber(propEl, "Y", 0),
        z: getChildNumber(propEl, "Z", 0),
      };
      return { val: vec };
    }
    case "Color3":
    case "Color3uint8":
      return { val: parseColor3Node(propEl) };
    case "CoordinateFrame":
      return { val: parseCFrameNode(propEl) };
    case "OptionalCoordinateFrame": {
      const cfChild = propEl.children.find((c) => c.tagName === "CFrame");
      return { val: cfChild ? parseCFrameNode(cfChild) : null };
    }
    case "Ref":
      return { val: null, refId: text === "null" ? undefined : text };
    default:
      return { val: text || null };
  }
}

export function isRbxmxXml(text: string): boolean {
  const trimmed = text.trimStart();
  return trimmed.startsWith("<roblox") && !trimmed.startsWith("<roblox!");
}

export function parseRbxmx(xmlText: string): RbxInstance[] {
  const rootNode = parseMiniXml(xmlText);
  if (!rootNode) return [];

  let nextAutoId = 1;
  const byReferent = new Map<string, RbxInstance>();
  const pendingRefs: Array<{ inst: RbxInstance; propName: string; referent: string }> = [];

  const convertItem = (node: MiniXmlNode): RbxInstance => {
    const referent = node.attrs.referent || "";
    const className = node.attrs.class || "Instance";
    const inst: RbxInstance = {
      id: nextAutoId++,
      className,
      name: className,
      properties: {},
      children: [],
    };
    if (referent) byReferent.set(referent, inst);

    for (const child of node.children) {
      if (child.tagName === "Properties") {
        for (const propEl of child.children) {
          const propName = propEl.attrs.name;
          if (!propName) continue;
          const { val, refId } = parsePropValue(propEl);
          inst.properties[propName] = val;
          if (propName === "Name" && typeof val === "string" && val) {
            inst.name = val;
          }
          if (refId) {
            pendingRefs.push({ inst, propName, referent: refId });
          }
        }
      } else if (child.tagName === "Item") {
        inst.children.push(convertItem(child));
      }
    }

    return inst;
  };

  const roots: RbxInstance[] = [];
  if (rootNode.tagName === "Item") {
    roots.push(convertItem(rootNode));
  } else {
    for (const child of rootNode.children) {
      if (child.tagName === "Item") {
        roots.push(convertItem(child));
      }
    }
  }

  for (const { inst, propName, referent } of pendingRefs) {
    inst.properties[propName] = byReferent.get(referent) ?? null;
  }

  return roots;
}
