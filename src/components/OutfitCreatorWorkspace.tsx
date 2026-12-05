"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Bookmark,
  Check,
  FilePlus2,
  History,
  Layers,
  Loader2,
  Redo2,
  RotateCcw,
  Save,
  Shirt,
  ShoppingBag,
  Undo2,
  User,
} from "lucide-react";
import { useStudio } from "@/components/StudioProvider";
import {
  cloneOutfitRecipe,
  createDefaultOutfitDraft,
  createDefaultOutfitRecipe,
  equipAssetsOnRecipe,
  equipEmoteOnRecipe,
  getEmoteReplacementPosition,
  getEquippedAssetIds,
  isAnimationAsset,
  isEmoteAsset,
  isWearableAsset,
  MAX_EMOTE_SLOTS,
  removeAssetAtIndex,
  removeAssetFromRecipe,
  removeEmoteAtIndex,
  toggleAssetOnRecipe,
  updateAssetMetaOnRecipe,
} from "@/lib/outfit-utils";
import type {
  AvatarSpecResponse,
  CachedBundleInfo,
  CatalogItemSummaryResponse,
  CustomOutfit,
  OutfitAssetEntry,
  OutfitBodyColors,
  OutfitDraft,
  OutfitDraftSnapshot,
  OutfitItemAdjustment,
  OutfitRecipe,
  OutfitScales,
  RobloxOutfitSpecResponse,
  SavedWardrobeItem,
} from "@/lib/types";
import {
  CreatorCatalogTab,
  type CatalogCreatorFilter,
} from "./creator/CreatorCatalogTab";
import { CreatorWearingStrip } from "./creator/CreatorWearingStrip";
import {
  ItemDetailModal,
  type ItemDetailTarget,
} from "./creator/ItemDetailModal";
import { LoadPlayerPopover } from "./creator/LoadPlayerPopover";
import { OutfitsLibraryTab } from "./library/OutfitsLibraryTab";
import { WardrobeLibraryTab } from "./library/WardrobeLibraryTab";
import {
  OutfitCreatorStage,
  type OutfitCreatorStageHandle,
} from "./outfits/OutfitCreatorStage";
import { OutfitInspectorPane } from "./outfits/OutfitInspectorPane";

export type CreatorCanvasTab = "catalog" | "saved" | "outfits" | "wearing" | "body";

interface PassiveAssetPatch {
  price: number | null;
  isOffSale: boolean | null;
  creatorName?: string | null;
  name?: string;
  assetType?: string;
  thumbnailUrl?: string | null;
  bundle?: CachedBundleInfo | null;
}

interface PendingEmoteEdit {
  recipe: OutfitRecipe;
  entry: OutfitAssetEntry;
  remaining: OutfitAssetEntry[];
  expectedRecipe: OutfitRecipe;
  commit: (recipe: OutfitRecipe) => void;
}

function normalizeCreatorTab(raw: string | null): CreatorCanvasTab | null {
  if (raw === "catalog") return "catalog";
  if (raw === "saved" || raw === "accessories" || raw === "wardrobe") return "saved";
  if (raw === "outfits") return "outfits";
  if (raw === "wearing") return "wearing";
  if (raw === "body") return "body";
  return null;
}

function formatRevisionTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(ts);
  }
}

function isSnapshotMeaningful(draft: OutfitDraft): boolean {
  return Boolean(
    draft.dirty ||
      draft.linkedOutfitId !== null ||
      draft.recipe.items.length > 0 ||
      (draft.recipe.emotes?.length || 0) > 0 ||
      draft.name !== "Untitled Outfit"
  );
}

function toSnapshot(d: OutfitDraft): OutfitDraftSnapshot {
  return {
    name: d.name,
    linkedOutfitId: d.linkedOutfitId,
    recipe: cloneOutfitRecipe(d.recipe),
  };
}

export function OutfitCreatorWorkspace() {
  const searchParams = useSearchParams();
  const {
    hydrated,
    prefs,
    authNonce,
    setAccountOpen,
    outfitsMap,
    outfitsMapRef,
    allOutfitItems,
    allWardrobeItems,
    wardrobeMapRef,
    activeOutfitDraftRef,
    updateActiveOutfitDraft,
    activeOutfitHistory,
    activeOutfitHistoryRef,
    updateActiveOutfitHistory,
    saveDraftAsOutfit,
    restoreOutfitRevision,
    pushToast,
  } = useStudio();

  const stageRef = useRef<OutfitCreatorStageHandle | null>(null);
  const initializedRef = useRef(false);
  const handledQueryRef = useRef<string>("");
  const resolvedAssetPatchRef = useRef<Map<number, PassiveAssetPatch>>(new Map());
  const hydratingAssetIdsRef = useRef<Set<number>>(new Set());

  const [draft, setDraft] = useState<OutfitDraft>(() => createDefaultOutfitDraft());
  const draftRef = useRef<OutfitDraft>(draft);
  draftRef.current = draft;

  const lastContinuousUndoAtRef = useRef(0);

  const [activeTab, setActiveTab] = useState<CreatorCanvasTab>("catalog");
  const [stageExpanded, setStageExpanded] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState<number | null>(null);
  const [hiddenAssetIds, setHiddenAssetIds] = useState<Set<number>>(() => new Set());
  const [pendingCustomThumb, setPendingCustomThumb] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [importingHandoff, setImportingHandoff] = useState(false);
  const [refreshingDraftPrices, setRefreshingDraftPrices] = useState(false);

  const [inspectTarget, setInspectTarget] = useState<ItemDetailTarget | null>(null);
  const [creatorFilter, setCreatorFilter] = useState<CatalogCreatorFilter | null>(null);
  const [pendingEmoteEdit, setPendingEmoteEdit] = useState<PendingEmoteEdit | null>(null);
  const pendingEmoteEditRef = useRef<PendingEmoteEdit | null>(null);
  const emoteDialogRef = useRef<HTMLDivElement | null>(null);

  const [initialInspectOutfitId, setInitialInspectOutfitId] = useState<string | null>(null);
  const [initialTagItemKey, setInitialTagItemKey] = useState<string | null>(null);
  const [outfitAssetFilter, setOutfitAssetFilter] = useState<{
    id: number;
    name: string;
  } | null>(null);

  const linkedOutfit = draft.linkedOutfitId
    ? outfitsMap.get(draft.linkedOutfitId) || null
    : null;

  const equippedAssetIds = useMemo(
    () => getEquippedAssetIds(draft.recipe),
    [draft.recipe.items, draft.recipe.emotes]
  );

  const wearablesCount = useMemo(
    () => draft.recipe.items.filter(isWearableAsset).length,
    [draft.recipe.items]
  );

  const setDraftAndPersist = useCallback(
    (next: OutfitDraft, opts?: { immediate?: boolean }) => {
      draftRef.current = next;
      setDraft(next);
      updateActiveOutfitDraft(next, opts);
    },
    [updateActiveOutfitDraft]
  );

  const applyRecipeEdit = useCallback(
    (
      updater: (prev: OutfitRecipe) => OutfitRecipe,
      opts?: {
        continuous?: boolean;
        nextName?: string;
        linkedOutfitId?: string | null;
        resetHidden?: boolean;
      }
    ) => {
      const current = draftRef.current;
      const nextRecipe = updater(current.recipe);
      const now = Date.now();

      const pushUndoSnapshot = () => {
        const curHistory = activeOutfitHistoryRef.current;
        updateActiveOutfitHistory({
          past: [...curHistory.past.slice(-24), toSnapshot(current)],
          future: [],
        });
      };

      if (opts?.continuous) {
        if (now - lastContinuousUndoAtRef.current > 400) {
          pushUndoSnapshot();
        }
        lastContinuousUndoAtRef.current = now;
      } else {
        lastContinuousUndoAtRef.current = 0;
        pushUndoSnapshot();
      }

      if (opts?.resetHidden) {
        setHiddenAssetIds(new Set());
      }
      setPendingCustomThumb(null);

      setDraftAndPersist({
        name: opts?.nextName !== undefined ? opts.nextName : current.name,
        linkedOutfitId:
          opts?.linkedOutfitId !== undefined ? opts.linkedOutfitId : current.linkedOutfitId,
        dirty: true,
        updatedAt: now,
        recipe: nextRecipe,
      });
    },
    [activeOutfitHistoryRef, setDraftAndPersist, updateActiveOutfitHistory]
  );

  const replaceDraftWithUndo = useCallback(
    (
      nextRecipe: OutfitRecipe,
      nextName: string,
      linkedOutfitId: string | null,
      dirty: boolean
    ) => {
      const current = draftRef.current;
      if (isSnapshotMeaningful(current)) {
        const curHistory = activeOutfitHistoryRef.current;
        updateActiveOutfitHistory(
          {
            past: [...curHistory.past.slice(-24), toSnapshot(current)],
            future: [],
          },
          { immediate: true }
        );
      }
      lastContinuousUndoAtRef.current = 0;
      setHiddenAssetIds(new Set());
      setSelectedAssetId(null);
      setPendingCustomThumb(null);
      setHistoryOpen(false);
      setDraftAndPersist(
        {
          name: nextName,
          linkedOutfitId,
          dirty,
          updatedAt: Date.now(),
          recipe: cloneOutfitRecipe(nextRecipe),
        },
        { immediate: true }
      );
    },
    [activeOutfitHistoryRef, setDraftAndPersist, updateActiveOutfitHistory]
  );

  const setPendingEmote = useCallback((pending: PendingEmoteEdit | null) => {
    pendingEmoteEditRef.current = pending;
    setPendingEmoteEdit(pending);
  }, []);

  const continueEquipEntries = useCallback(
    (
      recipe: OutfitRecipe,
      entries: readonly OutfitAssetEntry[],
      expectedRecipe: OutfitRecipe,
      commit: (recipe: OutfitRecipe) => void
    ) => {
      if (draftRef.current.recipe !== expectedRecipe) {
        setPendingEmote(null);
        pushToast("The outfit changed. Try equipping those items again.", "error");
        return;
      }
      const result = equipAssetsOnRecipe(recipe, entries);
      if (result.status === "needs-emote-replacement") {
        setPendingEmote({ ...result, expectedRecipe, commit });
      } else {
        setPendingEmote(null);
        commit(result.recipe);
      }
    },
    [pushToast, setPendingEmote]
  );

  const requestEquipEntries = useCallback(
    (
      recipe: OutfitRecipe,
      entries: readonly OutfitAssetEntry[],
      commit: (recipe: OutfitRecipe) => void
    ) => {
      continueEquipEntries(recipe, entries, draftRef.current.recipe, commit);
    },
    [continueEquipEntries]
  );

  const handleReplaceEmote = useCallback(
    (index: number) => {
      const pending = pendingEmoteEditRef.current;
      if (!pending) return;
      if (draftRef.current.recipe !== pending.expectedRecipe) {
        setPendingEmote(null);
        pushToast("The outfit changed. Try equipping those items again.", "error");
        return;
      }
      const result = equipEmoteOnRecipe(pending.recipe, pending.entry, index);
      if (result.status !== "equipped") {
        pushToast("That emote cannot be replaced in a valid slot.", "error");
        return;
      }
      continueEquipEntries(result.recipe, pending.remaining, pending.expectedRecipe, pending.commit);
    },
    [continueEquipEntries, pushToast, setPendingEmote]
  );

  const choosingEmote = pendingEmoteEdit !== null;
  useEffect(() => {
    if (!choosingEmote) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    emoteDialogRef.current?.querySelector<HTMLButtonElement>("[data-emote-cancel]")?.focus();
    return () => {
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [choosingEmote]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!pendingEmoteEditRef.current) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setPendingEmote(null);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && ["s", "y", "z"].includes(event.key.toLowerCase())) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (event.key !== "Tab") return;
      const buttons = Array.from(
        emoteDialogRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") || []
      );
      if (buttons.length === 0) return;
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (!emoteDialogRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [setPendingEmote]);

  const handleUndo = useCallback(() => {
    const curHistory = activeOutfitHistoryRef.current;
    if (curHistory.past.length === 0) return;

    const previous = curHistory.past[curHistory.past.length - 1];
    const rest = curHistory.past.slice(0, -1);
    const current = draftRef.current;

    updateActiveOutfitHistory(
      {
        past: rest,
        future: [toSnapshot(current), ...curHistory.future.slice(0, 24)],
      },
      { immediate: true }
    );
    lastContinuousUndoAtRef.current = 0;
    setPendingCustomThumb(null);
    setHiddenAssetIds(new Set());
    setDraftAndPersist(
      {
        name: previous.name,
        linkedOutfitId: previous.linkedOutfitId,
        dirty: true,
        updatedAt: Date.now(),
        recipe: cloneOutfitRecipe(previous.recipe),
      },
      { immediate: true }
    );
  }, [activeOutfitHistoryRef, setDraftAndPersist, updateActiveOutfitHistory]);

  const handleRedo = useCallback(() => {
    const curHistory = activeOutfitHistoryRef.current;
    if (curHistory.future.length === 0) return;

    const [nextSnap, ...rest] = curHistory.future;
    const current = draftRef.current;

    updateActiveOutfitHistory(
      {
        past: [...curHistory.past.slice(-24), toSnapshot(current)],
        future: rest,
      },
      { immediate: true }
    );
    lastContinuousUndoAtRef.current = 0;
    setPendingCustomThumb(null);
    setHiddenAssetIds(new Set());
    setDraftAndPersist(
      {
        name: nextSnap.name,
        linkedOutfitId: nextSnap.linkedOutfitId,
        dirty: true,
        updatedAt: Date.now(),
        recipe: cloneOutfitRecipe(nextSnap.recipe),
      },
      { immediate: true }
    );
  }, [activeOutfitHistoryRef, setDraftAndPersist, updateActiveOutfitHistory]);

  const handleSave = useCallback(
    (mode: "save" | "save-as-new") => {
      const current = draftRef.current;
      const thumbMode: CustomOutfit["thumbnailMode"] = pendingCustomThumb
        ? "custom-angle"
        : "front-auto";
      const thumbUrl =
        pendingCustomThumb ?? stageRef.current?.captureThumbnail("front-auto") ?? null;

      const saved = saveDraftAsOutfit({
        draft: current,
        mode,
        name: current.name,
        thumbnailDataUrl: thumbUrl,
        thumbnailMode: thumbMode,
      });

      draftRef.current = {
        name: saved.name,
        linkedOutfitId: saved.id,
        dirty: false,
        updatedAt: saved.updatedAt,
        recipe: cloneOutfitRecipe(saved.recipe),
      };
      setDraft(draftRef.current);
      setPendingCustomThumb(null);
    },
    [pendingCustomThumb, saveDraftAsOutfit]
  );

  // Hydrate initial working draft once IndexedDB is ready
  useEffect(() => {
    if (!hydrated || initializedRef.current) return;
    initializedRef.current = true;
    const stored = activeOutfitDraftRef.current;
    if (stored && stored.recipe) {
      setDraft({
        ...stored,
        recipe: cloneOutfitRecipe(stored.recipe),
      });
    }
  }, [activeOutfitDraftRef, hydrated]);

  // Process incoming cross-workspace query parameters cleanly
  useEffect(() => {
    if (!hydrated) return;
    const rawQuery = searchParams.toString();
    if (!rawQuery || handledQueryRef.current === rawQuery) return;
    handledQueryRef.current = rawQuery;

    const stripQuery = () => {
      if (typeof window !== "undefined") {
        window.history.replaceState({}, "", "/creator");
      }
    };

    const resolveAssetEntry = async (assetId: number): Promise<OutfitAssetEntry> => {
      const saved = wardrobeMapRef.current.get(`Asset:${assetId}`);
      if (saved) {
        return {
          assetId,
          assetType: saved.assetType,
          cached: {
            name: saved.name,
            creatorName: saved.creatorName,
            price: saved.price,
            isOffSale: saved.isOffSale,
            thumbnailUrl: saved.thumbnailUrl,
            priceCheckedAt: saved.priceCheckedAt,
          },
        };
      }
      try {
        const res = await fetch(`/api/catalog/assets/${assetId}?type=Asset`);
        if (res.ok) {
          const info = (await res.json()) as CatalogItemSummaryResponse;
          return {
            assetId,
            assetType: info.assetType || "Accessory",
            ...(typeof info.assetTypeId === "number" ? { assetTypeId: info.assetTypeId } : {}),
            cached: {
              name: info.name || `Asset ${assetId}`,
              creatorName: info.creatorName,
              price: info.price,
              isOffSale: info.isOffSale,
              thumbnailUrl: info.thumbnailUrl,
              priceCheckedAt: Date.now(),
              ...(info.bundle !== undefined ? { bundle: info.bundle } : {}),
            },
          };
        }
      } catch {
        // ignore metadata lookup failure
      }
      return { assetId, assetType: "Accessory" };
    };

    const tabParam = normalizeCreatorTab(searchParams.get("tab"));
    const inspectOutfitParam = searchParams.get("inspectOutfit");
    const tagItemParam = searchParams.get("tagItem");

    if (tabParam) setActiveTab(tabParam);
    if (inspectOutfitParam) {
      setActiveTab("outfits");
      setInitialInspectOutfitId(inspectOutfitParam);
    }
    if (tagItemParam) {
      setActiveTab("saved");
      setInitialTagItemKey(tagItemParam);
    }

    const isNew = searchParams.get("new") === "1";
    const outfitIdParam = searchParams.get("outfitId");
    const importUserParam = searchParams.get("importUser");
    const importRobloxOutfitParam = searchParams.get("importRobloxOutfit");
    const addAssetParam = searchParams.get("addAsset");
    const addAssetsParam = searchParams.get("addAssets");
    const startAssetsParam = searchParams.get("startAssets");

    if (isNew) {
      const fresh = createDefaultOutfitDraft(draftRef.current.recipe.rigType);
      replaceDraftWithUndo(fresh.recipe, fresh.name, null, false);
      stripQuery();
      return;
    }

    if (outfitIdParam) {
      const found = outfitsMapRef.current.get(outfitIdParam);
      if (found) {
        replaceDraftWithUndo(found.recipe, found.name, found.id, false);
      } else {
        pushToast("Saved outfit not found", "error");
      }
      stripQuery();
      return;
    }

    if (importUserParam && /^\d+$/.test(importUserParam)) {
      const uid = Number(importUserParam);
      setImportingHandoff(true);
      (async () => {
        try {
          const res = await fetch(`/api/users/${uid}/avatar-spec`);
          const data = (await res.json().catch(() => ({}))) as Partial<AvatarSpecResponse> & {
            error?: string;
          };
          if (!res.ok || !data.recipe) {
            throw new Error(data.error || `Failed to load player avatar (HTTP ${res.status})`);
          }
          const suggested =
            data.user?.username || data.user?.displayName || `Player ${uid}`;
          replaceDraftWithUndo(data.recipe, suggested, null, true);
          pushToast(`Loaded @${suggested} onto stage`, "success");
        } catch (err) {
          pushToast(err instanceof Error ? err.message : "Failed to import player", "error");
        } finally {
          setImportingHandoff(false);
          stripQuery();
        }
      })();
      return;
    }

    if (importRobloxOutfitParam && /^\d+$/.test(importRobloxOutfitParam)) {
      const oid = Number(importRobloxOutfitParam);
      setImportingHandoff(true);
      (async () => {
        try {
          const res = await fetch(`/api/outfits/${oid}`);
          const data = (await res.json().catch(() => ({}))) as Partial<RobloxOutfitSpecResponse> & {
            error?: string;
          };
          if (!res.ok || !data.recipe) {
            throw new Error(data.error || `Failed to load outfit (HTTP ${res.status})`);
          }
          replaceDraftWithUndo(data.recipe, data.name || `Outfit ${oid}`, null, true);
          pushToast(`Loaded "${data.name || oid}" onto stage`, "success");
        } catch (err) {
          pushToast(err instanceof Error ? err.message : "Failed to load outfit", "error");
        } finally {
          setImportingHandoff(false);
          stripQuery();
        }
      })();
      return;
    }

    const csv = startAssetsParam || addAssetsParam || addAssetParam;
    if (csv) {
      const ids = csv
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
      if (ids.length === 0) {
        stripQuery();
        return;
      }

      setImportingHandoff(true);
      (async () => {
        try {
          const entries = await Promise.all(ids.map((id) => resolveAssetEntry(id)));
          if (startAssetsParam) {
            requestEquipEntries(createDefaultOutfitRecipe("R15"), entries, (nextRecipe) => {
              replaceDraftWithUndo(nextRecipe, "Custom Outfit", null, true);
              pushToast(`Started new outfit with ${entries.length} items`, "success");
            });
          } else {
            requestEquipEntries(draftRef.current.recipe, entries, (nextRecipe) => {
              applyRecipeEdit(() => nextRecipe);
              pushToast(
                entries.length === 1
                  ? `Tried on "${entries[0].cached?.name || entries[0].assetId}"`
                  : `Added ${entries.length} items to draft`,
                "success"
              );
            });
          }
        } finally {
          setImportingHandoff(false);
          stripQuery();
        }
      })();
      return;
    }

    if (tabParam || inspectOutfitParam || tagItemParam) {
      stripQuery();
    }
  }, [
    applyRecipeEdit,
    hydrated,
    outfitsMapRef,
    pushToast,
    requestEquipEntries,
    replaceDraftWithUndo,
    searchParams,
    wardrobeMapRef,
  ]);

  // Keyboard shortcuts: Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl/Cmd+S
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();

      if (key === "s") {
        e.preventDefault();
        handleSave("save");
        return;
      }

      const tag = (document.activeElement?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea") return;

      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((key === "z" && e.shiftKey) || key === "y") {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleRedo, handleSave, handleUndo]);

  // Silently hydrate missing bundle pricing metadata for off-sale / unpriced wearables in active draft
  const missingBundleIdsKey = draft.recipe.items
    .filter(
      (item) =>
        isWearableAsset(item) &&
        (item.cached?.isOffSale || item.cached?.price == null) &&
        item.cached?.bundle === undefined &&
        !hydratingAssetIdsRef.current.has(item.assetId)
    )
    .map((item) => item.assetId)
    .sort((a, b) => a - b)
    .join(",");

  useEffect(() => {
    if (!hydrated || !missingBundleIdsKey) return;
    const candidateIds = missingBundleIdsKey
      .split(",")
      .map(Number)
      .filter((id) => Number.isInteger(id) && id > 0);
    if (candidateIds.length === 0) return;

    const applyPatchesToDraft = (patches: Map<number, PassiveAssetPatch>) => {
      if (patches.size === 0) return;
      const now = Date.now();
      const current = draftRef.current;
      let changed = false;
      const nextItems = current.recipe.items.map((item) => {
        const patch = patches.get(item.assetId);
        if (!patch || item.cached?.bundle !== undefined) return item;
        changed = true;
        return {
          ...item,
          ...(patch.assetType && item.assetType === "Asset"
            ? { assetType: patch.assetType }
            : {}),
          cached: {
            name: patch.name || item.cached?.name || `Asset ${item.assetId}`,
            creatorName: patch.creatorName ?? item.cached?.creatorName ?? null,
            price: patch.price ?? item.cached?.price ?? null,
            isOffSale: patch.isOffSale ?? item.cached?.isOffSale ?? null,
            thumbnailUrl: patch.thumbnailUrl ?? item.cached?.thumbnailUrl ?? null,
            priceCheckedAt: now,
            bundle: patch.bundle ?? null,
          },
        };
      });
      if (changed) {
        setDraftAndPersist({
          ...current,
          recipe: { ...current.recipe, items: nextItems },
        });
      }
    };

    const cachedPatches = new Map<number, PassiveAssetPatch>();
    const fetchIds: number[] = [];
    for (const id of candidateIds) {
      const cached = resolvedAssetPatchRef.current.get(id);
      if (cached) {
        cachedPatches.set(id, cached);
      } else if (!hydratingAssetIdsRef.current.has(id)) {
        hydratingAssetIdsRef.current.add(id);
        fetchIds.push(id);
      }
    }

    if (cachedPatches.size > 0) applyPatchesToDraft(cachedPatches);
    if (fetchIds.length === 0) return;

    let cancelled = false;
    (async () => {
      const mergedPatches: Record<string, PassiveAssetPatch> = {};
      try {
        for (let i = 0; i < fetchIds.length; i += 100) {
          if (cancelled) return;
          const chunk = fetchIds.slice(i, i + 100);
          try {
            const res = await fetch("/api/catalog/refresh-prices", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                items: chunk.map((id) => ({ id, itemType: "Asset" })),
              }),
            });
            if (!res.ok) continue;
            const data = (await res.json()) as { items?: typeof mergedPatches };
            Object.assign(mergedPatches, data.items || {});
          } catch {
            // ignore network hiccup
          }
        }

        if (cancelled) return;
        const freshPatches = new Map<number, PassiveAssetPatch>();
        for (const id of fetchIds) {
          const patch = mergedPatches[`Asset:${id}`] ?? {
            price: null,
            isOffSale: null,
            bundle: null,
          };
          resolvedAssetPatchRef.current.set(id, patch);
          freshPatches.set(id, patch);
        }
        applyPatchesToDraft(freshPatches);
      } finally {
        for (const id of fetchIds) hydratingAssetIdsRef.current.delete(id);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [hydrated, missingBundleIdsKey, setDraftAndPersist]);

  const handleToggleAsset = useCallback(
    (entry: OutfitAssetEntry) => {
      const current = draftRef.current.recipe;
      const result = toggleAssetOnRecipe(current, entry);
      if (result.needsEmoteReplacement) {
        requestEquipEntries(current, [entry], (recipe) => applyRecipeEdit(() => recipe));
      } else if (result.recipe !== current) {
        applyRecipeEdit(() => result.recipe);
      }
    },
    [applyRecipeEdit, requestEquipEntries]
  );

  const handleToggleBundleAll = useCallback(
    (entries: OutfitAssetEntry[]) => {
      if (entries.length === 0) return;
      const current = draftRef.current.recipe;
      const uniqueEntries = [...new Map(entries.map((entry) => [entry.assetId, entry])).values()];
      const equipped = getEquippedAssetIds(current);
      if (uniqueEntries.every((entry) => equipped.has(entry.assetId))) {
        applyRecipeEdit((prev) => {
          let next = prev;
          for (const entry of uniqueEntries) {
            const itemIndex = next.items.findIndex((item) => item.assetId === entry.assetId);
            const emoteIndex = (next.emotes || []).findIndex(
              (emote) => emote.assetId === entry.assetId
            );
            if (emoteIndex >= 0 && (isEmoteAsset(entry) || itemIndex < 0)) {
              next = removeEmoteAtIndex(next, emoteIndex);
            } else if (itemIndex >= 0) {
              next = removeAssetAtIndex(next, itemIndex);
            }
          }
          return next;
        });
      } else {
        requestEquipEntries(current, uniqueEntries, (recipe) => applyRecipeEdit(() => recipe));
      }
    },
    [applyRecipeEdit, requestEquipEntries]
  );

  const handleRemoveAnimation = useCallback(
    (index: number) => {
      const entry = draftRef.current.recipe.items[index];
      if (!entry || !isAnimationAsset(entry)) {
        pushToast("That animation is no longer in the outfit.", "error");
        return;
      }
      applyRecipeEdit((prev) => removeAssetAtIndex(prev, index));
      setSelectedAssetId((current) => (current === entry.assetId ? null : current));
    },
    [applyRecipeEdit, pushToast]
  );

  const handleRemoveEmote = useCallback(
    (index: number) => {
      if (!draftRef.current.recipe.emotes?.[index]) {
        pushToast("That emote is no longer in the outfit.", "error");
        return;
      }
      applyRecipeEdit((prev) => removeEmoteAtIndex(prev, index));
    },
    [applyRecipeEdit, pushToast]
  );

  const handleRemoveAsset = useCallback(
    (assetId: number) => {
      applyRecipeEdit((prev) => removeAssetFromRecipe(prev, assetId));
      setHiddenAssetIds((prev) => {
        if (!prev.has(assetId)) return prev;
        const next = new Set(prev);
        next.delete(assetId);
        return next;
      });
      setSelectedAssetId((cur) => (cur === assetId ? null : cur));
    },
    [applyRecipeEdit]
  );

  const handleClearWearables = useCallback(() => {
    applyRecipeEdit(
      (prev) => ({
        ...cloneOutfitRecipe(prev),
        items: prev.items.filter(isAnimationAsset),
      }),
      { resetHidden: true }
    );
    setSelectedAssetId(null);
  }, [applyRecipeEdit]);

  const handleSelectWearableFromStrip = useCallback((assetId: number) => {
    setSelectedAssetId(assetId);
    setActiveTab("wearing");
    requestAnimationFrame(() => {
      const row = document.querySelector(`[data-asset-id="${assetId}"]`);
      row?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  }, []);

  const handleMoreFromCreator = useCallback(
    (creatorName: string, creatorType?: "User" | "Group" | null) => {
      setCreatorFilter({ name: creatorName, type: creatorType ?? null });
      setActiveTab("catalog");
    },
    []
  );

  const handleRefreshDraftPrices = useCallback(async () => {
    const wearables = draftRef.current.recipe.items.filter(isWearableAsset);
    if (wearables.length === 0 || refreshingDraftPrices) return;
    setRefreshingDraftPrices(true);
    try {
      const merged: Record<string, PassiveAssetPatch> = {};
      for (let i = 0; i < wearables.length; i += 100) {
        const chunk = wearables.slice(i, i + 100);
        const res = await fetch("/api/catalog/refresh-prices", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: chunk.map((w) => ({ id: w.assetId, itemType: "Asset" })),
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { items?: typeof merged };
          Object.assign(merged, data.items || {});
        }
      }
      const now = Date.now();
      const current = draftRef.current;
      const nextItems = current.recipe.items.map((item) => {
        const p = merged[`Asset:${item.assetId}`];
        if (!p) return item;
        return {
          ...item,
          ...(p.assetType && item.assetType === "Asset" ? { assetType: p.assetType } : {}),
          cached: {
            name: p.name || item.cached?.name || `Asset ${item.assetId}`,
            creatorName: p.creatorName ?? item.cached?.creatorName ?? null,
            price: p.price ?? null,
            isOffSale: p.isOffSale ?? null,
            thumbnailUrl: p.thumbnailUrl ?? item.cached?.thumbnailUrl ?? null,
            priceCheckedAt: now,
            ...(p.bundle !== undefined ? { bundle: p.bundle } : item.cached?.bundle ? { bundle: item.cached.bundle } : {}),
          },
        };
      });
      setDraftAndPersist({
        ...current,
        recipe: { ...current.recipe, items: nextItems },
      });
      pushToast("Updated prices for worn items", "success");
    } catch {
      pushToast("Failed to refresh prices", "error");
    } finally {
      setRefreshingDraftPrices(false);
    }
  }, [pushToast, refreshingDraftPrices, setDraftAndPersist]);

  const wardrobeToEntry = (item: SavedWardrobeItem): OutfitAssetEntry => ({
    assetId: item.id,
    assetType: item.assetType,
    cached: {
      name: item.name,
      creatorName: item.creatorName,
      price: item.price,
      isOffSale: item.isOffSale,
      thumbnailUrl: item.thumbnailUrl,
      priceCheckedAt: item.priceCheckedAt,
    },
  });

  const revisions = linkedOutfit?.revisions ?? [];
  const { past, future } = activeOutfitHistory;

  return (
    <main className="oc-shell">
      {/* Slim Creator Action Toolbar */}
      <div className="oc-toolbar">
        <div className="oc-toolbar-left">
          <div className="oc-name-wrap">
            <input
              type="text"
              className="oc-name-input"
              aria-label="Outfit name"
              value={draft.name}
              placeholder="Outfit name..."
              onChange={(e) => {
                const name = e.target.value;
                setDraftAndPersist({
                  ...draftRef.current,
                  name,
                  dirty: true,
                  updatedAt: Date.now(),
                });
              }}
            />
            {draft.dirty && (
              <span className="oc-dirty-badge" title="Unsaved changes">
                Unsaved
              </span>
            )}
          </div>

          <div className="oc-undo-group">
            <button
              type="button"
              className="icon-btn"
              disabled={past.length === 0}
              title={past.length > 0 ? `Undo (${past.length}) · Ctrl+Z` : "Undo (Ctrl+Z)"}
              onClick={handleUndo}
            >
              <Undo2 size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={future.length === 0}
              title={future.length > 0 ? `Redo (${future.length}) · Ctrl+Shift+Z` : "Redo (Ctrl+Shift+Z)"}
              onClick={handleRedo}
            >
              <Redo2 size={14} />
            </button>
          </div>

          <button
            type="button"
            className="pill-btn"
            title="Start a blank mannequin draft (Undoable)"
            onClick={() => {
              const fresh = createDefaultOutfitDraft(draft.recipe.rigType);
              replaceDraftWithUndo(fresh.recipe, fresh.name, null, false);
              pushToast("Started new blank outfit");
            }}
          >
            <FilePlus2 size={13} />
            <span>New</span>
          </button>

          <LoadPlayerPopover
            onLoadedAvatar={(spec) => {
              const suggested =
                spec.user.username || spec.user.displayName || `Player ${spec.user.id}`;
              replaceDraftWithUndo(spec.recipe, suggested, null, true);
              pushToast(`Loaded @${suggested} onto stage`, "success");
            }}
          />
        </div>

        <div className="oc-toolbar-right">
          {importingHandoff && (
            <span className="oc-importing-pill">
              <Loader2 size={12} className="spin" />
              <span>Loading…</span>
            </span>
          )}

          {linkedOutfit && (
            <div className="oc-history-anchor">
              <button
                type="button"
                className={`pill-btn ${historyOpen ? "active" : ""}`}
                disabled={revisions.length === 0}
                title={
                  revisions.length > 0
                    ? `${revisions.length} previous saved revision(s)`
                    : "No saved revisions yet"
                }
                onClick={() => setHistoryOpen((v) => !v)}
              >
                <History size={13} />
                <span>History ({revisions.length})</span>
              </button>

              {historyOpen && revisions.length > 0 && (
                <div className="oc-revisions-popover">
                  <div className="oc-group-label" style={{ marginBottom: 4 }}>
                    Last {revisions.length} Saved Revisions
                  </div>
                  {revisions.map((rev, idx) => (
                    <div key={`${rev.savedAt}-${idx}`} className="oc-revision-row">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="oc-revision-time">{formatRevisionTime(rev.savedAt)}</div>
                        <div className="oc-revision-meta">
                          {rev.recipe.rigType} ·{" "}
                          {rev.recipe.items.filter(isWearableAsset).length} items
                        </div>
                      </div>
                      <button
                        type="button"
                        className="chip-btn"
                        onClick={() => {
                          const snapshot = toSnapshot(draftRef.current);
                          const restored = restoreOutfitRevision(linkedOutfit.id, idx);
                          if (restored) {
                            const curHistory = activeOutfitHistoryRef.current;
                            updateActiveOutfitHistory(
                              {
                                past: [...curHistory.past.slice(-24), snapshot],
                                future: [],
                              },
                              { immediate: true }
                            );
                            setHiddenAssetIds(new Set());
                            setPendingCustomThumb(null);
                            setHistoryOpen(false);
                            lastContinuousUndoAtRef.current = 0;
                            setDraftAndPersist(
                              {
                                name: restored.name,
                                linkedOutfitId: restored.id,
                                dirty: false,
                                updatedAt: restored.updatedAt,
                                recipe: cloneOutfitRecipe(restored.recipe),
                              },
                              { immediate: true }
                            );
                          }
                        }}
                      >
                        <RotateCcw size={11} />
                        <span>Restore</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            className="pill-btn primary"
            onClick={() => handleSave("save")}
            title={linkedOutfit ? "Overwrite saved outfit (Ctrl+S)" : "Save new outfit (Ctrl+S)"}
          >
            <Save size={13} />
            <span>{linkedOutfit ? "Save" : "Save Outfit"}</span>
          </button>

          {linkedOutfit && (
            <button
              type="button"
              className="pill-btn"
              onClick={() => handleSave("save-as-new")}
              title="Save as a separate copy without modifying the original"
            >
              <Check size={13} />
              <span>Save as New</span>
            </button>
          )}
        </div>
      </div>

      {/* Adaptive 2-Zone Creator Grid */}
      <div className="creator-grid" data-stage-expanded={stageExpanded ? "true" : "false"}>
        {/* Left Rail: Persistent Live 3D Stage + Compact Wearing Strip */}
        <div className="creator-left-rail">
          <OutfitCreatorStage
            ref={stageRef}
            recipe={draft.recipe}
            hiddenAssetIds={hiddenAssetIds}
            selectedAssetId={selectedAssetId}
            expanded={stageExpanded}
            hasCustomAngleLock={Boolean(pendingCustomThumb)}
            authNonce={authNonce}
            onToggleExpand={() => setStageExpanded((v) => !v)}
            onRequireAuth={() => setAccountOpen(true)}
            onPlaybackNotice={(message) => pushToast(message)}
            onCaptureCustomAngle={(url) => {
              setPendingCustomThumb(url);
              pushToast("Captured current camera angle for thumbnail", "success");
            }}
            onClearCustomAngle={() => {
              setPendingCustomThumb(null);
              pushToast("Thumbnail reset to auto front studio view");
            }}
          />

          <CreatorWearingStrip
            recipe={draft.recipe}
            hiddenAssetIds={hiddenAssetIds}
            selectedAssetId={selectedAssetId}
            onSelectWearable={handleSelectWearableFromStrip}
            onRemoveAsset={handleRemoveAsset}
            onInspectAsset={(assetId) => setInspectTarget({ id: assetId, itemType: "Asset" })}
            onClearWearables={handleClearWearables}
            onOpenWearingTab={() => setActiveTab("wearing")}
          />
        </div>

        {/* Right Primary Canvas: Browse/Organize + Avatar Inspector */}
        <section className="creator-right-canvas" aria-label="Creator Workspace">
          <div className="creator-mode-tabs" role="tablist" aria-label="Creator modes">
            <div className="creator-mode-group">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "catalog"}
                className={`creator-mode-tab ${activeTab === "catalog" ? "active" : ""}`}
                onClick={() => setActiveTab("catalog")}
              >
                <ShoppingBag size={14} />
                <span>Catalog</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "saved"}
                className={`creator-mode-tab ${activeTab === "saved" ? "active" : ""}`}
                onClick={() => setActiveTab("saved")}
              >
                <Bookmark size={14} />
                <span>Saved Items</span>
                <span className="count-pill">{allWardrobeItems.length}</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "outfits"}
                className={`creator-mode-tab ${activeTab === "outfits" ? "active" : ""}`}
                onClick={() => setActiveTab("outfits")}
              >
                <Layers size={14} />
                <span>Saved Outfits</span>
                <span className="count-pill">{allOutfitItems.length}</span>
              </button>
            </div>

            <div className="creator-mode-divider" aria-hidden="true" />

            <div className="creator-mode-group">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "wearing"}
                className={`creator-mode-tab ${activeTab === "wearing" ? "active" : ""}`}
                onClick={() => setActiveTab("wearing")}
              >
                <Shirt size={14} />
                <span>Wearing</span>
                <span className="count-pill">{wearablesCount}</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "body"}
                className={`creator-mode-tab ${activeTab === "body" ? "active" : ""}`}
                onClick={() => setActiveTab("body")}
              >
                <User size={14} />
                <span>Body · {draft.recipe.rigType}</span>
              </button>
            </div>
          </div>

          <div className="creator-canvas-body">
            {activeTab === "catalog" && (
              <CreatorCatalogTab
                equippedAssetIds={equippedAssetIds}
                authNonce={authNonce}
                creatorFilter={creatorFilter}
                onClearCreatorFilter={() => setCreatorFilter(null)}
                onTryAsset={handleToggleAsset}
                onInspectItem={(t) => setInspectTarget(t)}
                onRequireAuth={() => setAccountOpen(true)}
              />
            )}

            {activeTab === "saved" && (
              <div className="creator-embedded-lib">
                <WardrobeLibraryTab
                  cardSize={Math.min(prefs.cardSize, 185)}
                  initialTagItemKey={initialTagItemKey}
                  equippedAssetIds={equippedAssetIds}
                  onViewOutfitsUsingAsset={(id, name) => {
                    setOutfitAssetFilter({ id, name });
                    setActiveTab("outfits");
                  }}
                  onTryAsset={(item) => {
                    if (item.itemType === "Asset") {
                      handleToggleAsset(wardrobeToEntry(item));
                    } else {
                      setInspectTarget({
                        id: item.id,
                        itemType: "Bundle",
                        initialData: item,
                      });
                    }
                  }}
                  onInspectItem={(t) => setInspectTarget(t)}
                  onMoreFromCreator={(name) => handleMoreFromCreator(name)}
                  onAddSelectedToDraft={(items) => {
                    if (items.length === 0) return;
                    requestEquipEntries(draftRef.current.recipe, items.map(wardrobeToEntry), (next) => {
                      applyRecipeEdit(() => next);
                      pushToast(`Added ${items.length} items to active outfit`, "success");
                    });
                  }}
                  onStartOutfitFromSelected={(items) => {
                    if (items.length === 0) return;
                    requestEquipEntries(
                      createDefaultOutfitRecipe("R15"),
                      items.map(wardrobeToEntry),
                      (next) => {
                        replaceDraftWithUndo(next, "Custom Outfit", null, true);
                        pushToast(`Started new outfit with ${items.length} items`, "success");
                      }
                    );
                  }}
                />
              </div>
            )}

            {activeTab === "outfits" && (
              <div className="creator-embedded-lib">
                <OutfitsLibraryTab
                  cardSize={Math.min(prefs.cardSize, 195)}
                  initialInspectId={initialInspectOutfitId}
                  filterAsset={outfitAssetFilter}
                  activeLinkedOutfitId={draft.linkedOutfitId}
                  equippedAssetIds={equippedAssetIds}
                  onClearFilterAsset={() => setOutfitAssetFilter(null)}
                  onLoadOutfit={(outfit) => {
                    replaceDraftWithUndo(outfit.recipe, outfit.name, outfit.id, false);
                    pushToast(`Loaded "${outfit.name}" onto stage`, "success");
                  }}
                  onNewOutfit={() => {
                    const fresh = createDefaultOutfitDraft(draft.recipe.rigType);
                    replaceDraftWithUndo(fresh.recipe, fresh.name, null, false);
                    pushToast("Started new blank outfit");
                  }}
                  onTryAsset={handleToggleAsset}
                  onInspectItem={(t) => setInspectTarget(t)}
                />
              </div>
            )}

            {(activeTab === "wearing" || activeTab === "body") && (
              <OutfitInspectorPane
                mode={activeTab}
                recipe={draft.recipe}
                hiddenAssetIds={hiddenAssetIds}
                selectedAssetId={selectedAssetId}
                refreshingPrices={refreshingDraftPrices}
                onSelectAsset={setSelectedAssetId}
                onInspectItem={(t) => setInspectTarget(t)}
                onRefreshPrices={() => void handleRefreshDraftPrices()}
                onToggleHideAsset={(assetId) => {
                  setHiddenAssetIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(assetId)) next.delete(assetId);
                    else next.add(assetId);
                    return next;
                  });
                }}
                onRemoveAsset={handleRemoveAsset}
                onRemoveAnimation={handleRemoveAnimation}
                onRemoveEmote={handleRemoveEmote}
                onPreviewAnimation={(assetId, label, assetType) => {
                  const stage = stageRef.current;
                  if (!stage) {
                    pushToast("The 3D stage is not ready to preview this animation.", "error");
                    return;
                  }
                  stage.previewAnimation(assetId, label, assetType);
                }}
                onClearWearables={handleClearWearables}
                onUpdateAssetMeta={(assetId, meta: OutfitItemAdjustment | undefined) => {
                  applyRecipeEdit((prev) => updateAssetMetaOnRecipe(prev, assetId, meta), {
                    continuous: true,
                  });
                }}
                onChangeRigType={(rigType) => {
                  if (draftRef.current.recipe.rigType === rigType) return;
                  applyRecipeEdit((prev) => ({ ...cloneOutfitRecipe(prev), rigType }));
                }}
                onChangeBodyColors={(patch: Partial<OutfitBodyColors>) => {
                  applyRecipeEdit(
                    (prev) => ({
                      ...cloneOutfitRecipe(prev),
                      bodyColors: { ...prev.bodyColors, ...patch },
                    }),
                    { continuous: true }
                  );
                }}
                onChangeScales={(patch: Partial<OutfitScales>) => {
                  applyRecipeEdit(
                    (prev) => ({
                      ...cloneOutfitRecipe(prev),
                      scales: { ...prev.scales, ...patch },
                    }),
                    { continuous: true }
                  );
                }}
              />
            )}
          </div>
        </section>
      </div>

      {/* Shared Catalog / Bundle / Worn Item Detail Modal */}
      <ItemDetailModal
        target={inspectTarget}
        equippedAssetIds={equippedAssetIds}
        authNonce={authNonce}
        onClose={() => setInspectTarget(null)}
        onTryAsset={handleToggleAsset}
        onTryBundleAll={handleToggleBundleAll}
        onMoreFromCreator={handleMoreFromCreator}
        onRequireAuth={() => setAccountOpen(true)}
      />

      {pendingEmoteEdit && (
        <div className="item-detail-backdrop oc-emote-chooser-backdrop">
          <div
            ref={emoteDialogRef}
            className="lightbox-card oc-emote-chooser"
            role="dialog"
            aria-modal="true"
            aria-labelledby="oc-emote-chooser-title"
            aria-describedby="oc-emote-chooser-description"
          >
            <h2 id="oc-emote-chooser-title">Choose an emote to replace</h2>
            <p id="oc-emote-chooser-description">
              Roblox supports {MAX_EMOTE_SLOTS} equipped emotes. Choose an entry to replace with{" "}
              <strong>{pendingEmoteEdit.entry.cached?.name || `Emote ${pendingEmoteEdit.entry.assetId}`}</strong>.
              Other imported entries and positions stay unchanged.
            </p>
            <div className="oc-emote-choices">
              {(pendingEmoteEdit.recipe.emotes || []).map((emote, index) => {
                const replacementPosition = getEmoteReplacementPosition(pendingEmoteEdit.recipe, index);
                const inRange =
                  Number.isInteger(emote.position) &&
                  emote.position >= 1 &&
                  emote.position <= MAX_EMOTE_SLOTS;
                const name = emote.assetName || emote.cached?.name || `Emote ${emote.assetId}`;
                return (
                  <button
                    key={`${index}-${emote.assetId}`}
                    type="button"
                    className="oc-emote-choice"
                    disabled={replacementPosition === null}
                    onClick={() => handleReplaceEmote(index)}
                    aria-label={`Replace ${name}, ${inRange ? "slot" : "imported slot"} ${emote.position}`}
                  >
                    <strong>{name}</strong>
                    <span>
                      {inRange ? `Slot ${emote.position}` : `Imported slot ${emote.position}`}
                      {!inRange && replacementPosition !== null
                        ? ` → slot ${replacementPosition}`
                        : ""}
                      {replacementPosition === null ? " · No valid slot available" : ""}
                    </span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="pill-btn"
              data-emote-cancel
              onClick={() => setPendingEmote(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
