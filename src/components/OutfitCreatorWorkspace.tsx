"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Check,
  FilePlus2,
  History,
  Loader2,
  Redo2,
  RotateCcw,
  Save,
  Undo2,
} from "lucide-react";
import { useStudio } from "@/components/StudioProvider";
import {
  cloneOutfitRecipe,
  createDefaultOutfitDraft,
  createDefaultOutfitRecipe,
  equipAssetOnRecipe,
  isAnimationAsset,
  isWearableAsset,
  removeAssetFromRecipe,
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
  OutfitItemAdjustment,
  OutfitRecipe,
  OutfitScales,
  RobloxOutfitSpecResponse,
} from "@/lib/types";
import {
  OutfitCreatorStage,
  type OutfitCreatorStageHandle,
} from "./outfits/OutfitCreatorStage";
import { OutfitInspectorPane } from "./outfits/OutfitInspectorPane";
import { OutfitSourcesPane } from "./outfits/OutfitSourcesPane";

interface PassiveAssetPatch {
  price: number | null;
  isOffSale: boolean | null;
  creatorName?: string | null;
  name?: string;
  assetType?: string;
  thumbnailUrl?: string | null;
  bundle?: CachedBundleInfo | null;
}

const MAX_UNDO_HISTORY = 50;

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

export function OutfitCreatorWorkspace() {
  const searchParams = useSearchParams();
  const {
    hydrated,
    authNonce,
    setAccountOpen,
    outfitsMap,
    outfitsMapRef,
    wardrobeMapRef,
    activeOutfitDraftRef,
    updateActiveOutfitDraft,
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

  const [past, setPast] = useState<OutfitRecipe[]>([]);
  const pastRef = useRef<OutfitRecipe[]>(past);
  pastRef.current = past;

  const [future, setFuture] = useState<OutfitRecipe[]>([]);
  const futureRef = useRef<OutfitRecipe[]>(future);
  futureRef.current = future;
  const lastContinuousUndoAtRef = useRef(0);

  const [hiddenAssetIds, setHiddenAssetIds] = useState<Set<number>>(() => new Set());
  const [pendingCustomThumb, setPendingCustomThumb] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [importingHandoff, setImportingHandoff] = useState(false);

  const linkedOutfit = draft.linkedOutfitId
    ? outfitsMap.get(draft.linkedOutfitId) || null
    : null;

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
      opts?: { continuous?: boolean; nextName?: string; linkedOutfitId?: string | null; resetHidden?: boolean }
    ) => {
      const current = draftRef.current;
      const nextRecipe = updater(current.recipe);
      const now = Date.now();

      const pushUndoSnapshot = () => {
        const nextPast = [
          ...pastRef.current.slice(-(MAX_UNDO_HISTORY - 1)),
          cloneOutfitRecipe(current.recipe),
        ];
        pastRef.current = nextPast;
        setPast(nextPast);
        futureRef.current = [];
        setFuture([]);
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
    [setDraftAndPersist]
  );

  const loadOutfitCleanly = useCallback(
    (nextRecipe: OutfitRecipe, nextName: string, linkedOutfitId: string | null, dirty: boolean) => {
      const cleanRecipe = cloneOutfitRecipe(nextRecipe);
      pastRef.current = [];
      futureRef.current = [];
      setPast([]);
      setFuture([]);
      setHiddenAssetIds(new Set());
      setPendingCustomThumb(null);
      setHistoryOpen(false);
      lastContinuousUndoAtRef.current = 0;
      setDraftAndPersist(
        {
          name: nextName,
          linkedOutfitId,
          dirty,
          updatedAt: Date.now(),
          recipe: cleanRecipe,
        },
        { immediate: true }
      );
    },
    [setDraftAndPersist]
  );

  const handleUndo = useCallback(() => {
    const prevPast = pastRef.current;
    if (prevPast.length === 0) return;

    const previous = prevPast[prevPast.length - 1];
    const rest = prevPast.slice(0, -1);
    const current = draftRef.current;
    const nextFuture = [
      cloneOutfitRecipe(current.recipe),
      ...futureRef.current.slice(0, MAX_UNDO_HISTORY - 1),
    ];

    pastRef.current = rest;
    futureRef.current = nextFuture;
    setPast(rest);
    setFuture(nextFuture);
    setPendingCustomThumb(null);
    setDraftAndPersist({
      ...current,
      dirty: true,
      updatedAt: Date.now(),
      recipe: cloneOutfitRecipe(previous),
    });
  }, [setDraftAndPersist]);

  const handleRedo = useCallback(() => {
    const prevFuture = futureRef.current;
    if (prevFuture.length === 0) return;

    const [nextRec, ...rest] = prevFuture;
    const current = draftRef.current;
    const nextPast = [
      ...pastRef.current.slice(-(MAX_UNDO_HISTORY - 1)),
      cloneOutfitRecipe(current.recipe),
    ];

    futureRef.current = rest;
    pastRef.current = nextPast;
    setFuture(rest);
    setPast(nextPast);
    setPendingCustomThumb(null);
    setDraftAndPersist({
      ...current,
      dirty: true,
      updatedAt: Date.now(),
      recipe: cloneOutfitRecipe(nextRec),
    });
  }, [setDraftAndPersist]);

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
        window.history.replaceState({}, "", "/outfits");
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
        // ignore metadata lookup failure; composer can still load raw AssetId
      }
      return { assetId, assetType: "Accessory" };
    };

    const isNew = searchParams.get("new") === "1";
    const outfitIdParam = searchParams.get("outfitId");
    const importUserParam = searchParams.get("importUser");
    const importRobloxOutfitParam = searchParams.get("importRobloxOutfit");
    const addAssetParam = searchParams.get("addAsset");
    const addAssetsParam = searchParams.get("addAssets");
    const startAssetsParam = searchParams.get("startAssets");

    if (isNew) {
      const fresh = createDefaultOutfitDraft();
      loadOutfitCleanly(fresh.recipe, fresh.name, null, false);
      stripQuery();
      return;
    }

    if (outfitIdParam) {
      const found = outfitsMapRef.current.get(outfitIdParam);
      if (found) {
        loadOutfitCleanly(found.recipe, found.name, found.id, false);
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
          loadOutfitCleanly(data.recipe, suggested, null, true);
          pushToast(`Loaded @${suggested} into Outfit Creator`, "success");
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
          loadOutfitCleanly(data.recipe, data.name || `Outfit ${oid}`, null, true);
          pushToast(`Loaded "${data.name || oid}" into Outfit Creator`, "success");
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
            let nextRecipe = createDefaultOutfitRecipe("R15");
            for (const entry of entries) {
              nextRecipe = equipAssetOnRecipe(nextRecipe, entry);
            }
            loadOutfitCleanly(nextRecipe, "Custom Outfit", null, true);
            pushToast(`Started new outfit with ${entries.length} items`, "success");
          } else {
            applyRecipeEdit((prev) => {
              let r = prev;
              for (const entry of entries) {
                r = equipAssetOnRecipe(r, entry);
              }
              return r;
            });
            pushToast(
              entries.length === 1
                ? `Tried on "${entries[0].cached?.name || entries[0].assetId}"`
                : `Added ${entries.length} items to draft`,
              "success"
            );
          }
        } finally {
          setImportingHandoff(false);
          stripQuery();
        }
      })();
    }
  }, [
    applyRecipeEdit,
    hydrated,
    loadOutfitCleanly,
    outfitsMapRef,
    pushToast,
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

    if (cachedPatches.size > 0) {
      applyPatchesToDraft(cachedPatches);
    }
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
            // ignore network hiccup during passive bundle lookup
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
        for (const id of fetchIds) {
          hydratingAssetIdsRef.current.delete(id);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [hydrated, missingBundleIdsKey, setDraftAndPersist]);

  const revisions = linkedOutfit?.revisions ?? [];

  return (
    <main className="oc-shell">
      {/* Top Editor Action Bar */}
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

          <button
            type="button"
            className="pill-btn"
            title="Start a blank mannequin draft"
            onClick={() => {
              const fresh = createDefaultOutfitDraft(draft.recipe.rigType);
              loadOutfitCleanly(fresh.recipe, fresh.name, null, false);
              pushToast("Started new blank outfit");
            }}
          >
            <FilePlus2 size={13} />
            <span>New</span>
          </button>

          <div className="oc-undo-group">
            <button
              type="button"
              className="icon-btn"
              disabled={past.length === 0}
              title="Undo (Ctrl+Z)"
              onClick={handleUndo}
            >
              <Undo2 size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={future.length === 0}
              title="Redo (Ctrl+Shift+Z)"
              onClick={handleRedo}
            >
              <Redo2 size={14} />
            </button>
          </div>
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
                          const snapshot = cloneOutfitRecipe(draftRef.current.recipe);
                          const restored = restoreOutfitRevision(linkedOutfit.id, idx);
                          if (restored) {
                            const nextPast = [
                              ...pastRef.current.slice(-(MAX_UNDO_HISTORY - 1)),
                              snapshot,
                            ];
                            pastRef.current = nextPast;
                            futureRef.current = [];
                            setPast(nextPast);
                            setFuture([]);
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

      {/* 3-Pane Studio */}
      <div className="oc-grid">
        <OutfitSourcesPane
          recipe={draft.recipe}
          onToggleAsset={(entry) => {
            applyRecipeEdit((prev) => toggleAssetOnRecipe(prev, entry).recipe);
          }}
          onToggleBundleItems={(entries) => {
            if (entries.length === 0) return;
            applyRecipeEdit((prev) => {
              const prevIds = new Set(prev.items.map((i) => i.assetId));
              const allEquipped = entries.every((e) => prevIds.has(e.assetId));
              let next = cloneOutfitRecipe(prev);
              if (allEquipped) {
                for (const e of entries) {
                  next = removeAssetFromRecipe(next, e.assetId);
                }
              } else {
                for (const e of entries) {
                  next = equipAssetOnRecipe(next, e);
                }
              }
              return next;
            });
          }}
          onReplaceOutfit={(nextRecipe, suggestedName, linkedId) => {
            applyRecipeEdit(() => cloneOutfitRecipe(nextRecipe), {
              nextName: suggestedName || draft.name,
              linkedOutfitId: linkedId ?? null,
              resetHidden: true,
            });
          }}
          onMixItems={(items, opts) => {
            applyRecipeEdit((prev) => {
              let next = cloneOutfitRecipe(prev);
              if (opts?.mode === "replace") {
                next.items = next.items.filter(isAnimationAsset);
              }
              if (opts?.bodyFromRecipe) {
                next.rigType = opts.bodyFromRecipe.rigType;
                next.bodyColors = { ...opts.bodyFromRecipe.bodyColors };
                next.scales = { ...opts.bodyFromRecipe.scales };
              }
              for (const item of items) {
                next = equipAssetOnRecipe(next, item);
              }
              return next;
            });
          }}
        />

        <OutfitCreatorStage
          ref={stageRef}
          recipe={draft.recipe}
          hiddenAssetIds={hiddenAssetIds}
          hasCustomAngleLock={Boolean(pendingCustomThumb)}
          authNonce={authNonce}
          onRequireAuth={() => setAccountOpen(true)}
          onCaptureCustomAngle={(url) => {
            setPendingCustomThumb(url);
            pushToast("Captured current camera angle for thumbnail", "success");
          }}
          onClearCustomAngle={() => {
            setPendingCustomThumb(null);
            pushToast("Thumbnail reset to auto front studio view");
          }}
        />

        <OutfitInspectorPane
          recipe={draft.recipe}
          hiddenAssetIds={hiddenAssetIds}
          onToggleHideAsset={(assetId) => {
            setHiddenAssetIds((prev) => {
              const next = new Set(prev);
              if (next.has(assetId)) next.delete(assetId);
              else next.add(assetId);
              return next;
            });
          }}
          onRemoveAsset={(assetId) => {
            applyRecipeEdit((prev) => removeAssetFromRecipe(prev, assetId));
            setHiddenAssetIds((prev) => {
              if (!prev.has(assetId)) return prev;
              const next = new Set(prev);
              next.delete(assetId);
              return next;
            });
          }}
          onClearWearables={() => {
            applyRecipeEdit(
              (prev) => ({
                ...cloneOutfitRecipe(prev),
                items: prev.items.filter(isAnimationAsset),
              }),
              { resetHidden: true }
            );
          }}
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
      </div>
    </main>
  );
}
