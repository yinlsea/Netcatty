/* eslint-disable @typescript-eslint/no-explicit-any */
import React from "react";
import { ChevronDown, ChevronRight, Expand, Minimize2 } from "lucide-react";
import { HostNotesIndicator } from "../host/HostNotesIndicator";
import {
  VirtualizedGroupedHostCollection,
  VirtualizedHostCollection,
} from "./VirtualizedHostCollection";
import { VaultEntityIcon, vaultPrimaryIconClass } from "./VaultEntityIcon";
import {
  clearVaultDropIndicator,
  getVaultDropIntent,
  getVaultDropPosition,
  hasVaultDragType,
  handleVaultHostDropToGroup,
  markVaultDropIndicator,
  useVaultGridLayoutAnimation,
} from "./vaultReorderDrag";
import {
  hostCardFocusClassName,
  isHostClickFocusSelected,
  resolveGroupActivateAction,
  resolveHostActivateAction,
  shouldClearHostFocusOnBackgroundClick,
  type HostClickBehavior,
} from "../../domain/hostClickBehavior";
import type { GroupConfig, GroupNode, Host } from "../../domain/models";
import { VAULT_HOST_DRAG_IDS } from "../../domain/vaultHostDrag";
import { cn } from "../../lib/utils";
import { beginVaultHostCardDrag } from "./vaultHostDragImage";
import { useVaultHostMarquee } from "./useVaultHostMarquee";
import { VaultHostCard, type VaultHostCardPrimitives, type VaultHostCardSection } from "./VaultHostCard";
import {
  buildHostTreeGroupOrder,
  sortHostTreeGroups,
  type HostTreeSortMode,
  type HostTreeViewHandle,
} from "../HostTreeView";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../ui/tooltip";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "../ui/popover";

type VaultHostListSectionContext = Record<string, any>;

export const getVaultTreeAutoExpandKey = (
  search: string | undefined,
  selectedTags: string[] | undefined,
): string | undefined => {
  const normalizedSearch = search?.trim() ?? "";
  const normalizedTags = [...(selectedTags ?? [])].sort();
  return normalizedSearch || normalizedTags.length > 0
    ? JSON.stringify([normalizedSearch, normalizedTags])
    : undefined;
};

const isRelatedTargetInside = (
  currentTarget: HTMLElement,
  relatedTarget: EventTarget | null,
) => {
  return (
    typeof Node !== "undefined" &&
    relatedTarget instanceof Node &&
    currentTarget.contains(relatedTarget)
  );
};

const EMPTY_GROUP_PATH_SET = new Set<string>();
const EMPTY_HOST_ID_SET: ReadonlySet<string> = new Set();
const noopSetMultiSelectMode = (_enabled: boolean) => {};
const noopSetSelectedHostIds = (_ids: Set<string>) => {};

const findGroupNodeByPath = (nodes: GroupNode[], path: string): GroupNode | null => {
  for (const node of nodes) {
    if (node.path === path) return node;
    const child = findGroupNodeByPath(
      Object.values(node.children ?? {}) as GroupNode[],
      path,
    );
    if (child) return child;
  }
  return null;
};

export const buildVaultTreeGroupBreadcrumb = (
  nodes: GroupNode[],
  selectedPath: string | null,
): string | null => {
  if (!selectedPath) return null;
  const parts = selectedPath.split("/").filter(Boolean);
  if (parts.length <= 1) return null;
  const names: string[] = [];
  let currentPath = "";
  for (const part of parts) {
    currentPath = currentPath ? `${currentPath}/${part}` : part;
    const node = findGroupNodeByPath(nodes, currentPath);
    if (!node) return null;
    names.push(node.name);
  }
  return names.join(" > ");
};

type VaultTreeGroupMenuProps = {
  parent: GroupNode;
  selectedGroupPath: string | null;
  sortMode: HostTreeSortMode;
  groupConfigs: GroupConfig[];
  onSelect: (path: string) => void;
  onClose: () => void;
};

const TREE_GROUP_OPEN_DELAY_MS = 120;
const TREE_GROUP_CLOSE_DELAY_MS = 180;
const TREE_GROUP_POPOVER_PADDING_PX = 4;

function VaultTreeGroupPopoverContent(
  props: React.ComponentProps<typeof PopoverContent>,
): React.ReactElement {
  const { children, ...contentProps } = props;
  return (
    <PopoverContent
      {...contentProps}
      onFocusOutside={(event) => event.preventDefault()}
      onInteractOutside={(event) => {
        const target = event.target;
        if (target instanceof Element && target.closest('[data-vault-tree-menu="true"]')) {
          event.preventDefault();
        }
      }}
    >
      <div data-vault-tree-menu="true" className="contents">
        {children}
      </div>
    </PopoverContent>
  );
}

function VaultTreeGroupMenu({
  parent,
  selectedGroupPath,
  sortMode,
  groupConfigs,
  onSelect,
  onClose,
}: VaultTreeGroupMenuProps): React.ReactElement {
  const children = React.useMemo(() => {
    const orderByPath = sortMode === 'manual'
      ? buildHostTreeGroupOrder(groupConfigs)
      : undefined;
    return sortHostTreeGroups(
      Object.values(parent.children ?? {}) as GroupNode[],
      sortMode,
      orderByPath,
    );
  }, [groupConfigs, parent, sortMode]);
  const [openChildPath, setOpenChildPath] = React.useState<string | null>(null);
  const openTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearOpenTimer = React.useCallback(() => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
  }, []);
  const clearCloseTimer = React.useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);
  const clearTimers = React.useCallback(() => {
    clearOpenTimer();
    clearCloseTimer();
  }, [clearCloseTimer, clearOpenTimer]);

  React.useEffect(() => clearTimers, [clearTimers]);

  const scheduleOpenChild = React.useCallback((path: string) => {
    clearCloseTimer();
    clearOpenTimer();
    openTimerRef.current = setTimeout(() => {
      setOpenChildPath(path);
      openTimerRef.current = null;
    }, TREE_GROUP_OPEN_DELAY_MS);
  }, [clearCloseTimer, clearOpenTimer]);

  const scheduleCloseChild = React.useCallback(() => {
    clearOpenTimer();
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      setOpenChildPath(null);
      closeTimerRef.current = null;
    }, TREE_GROUP_CLOSE_DELAY_MS);
  }, [clearCloseTimer, clearOpenTimer]);

  const cancelCloseChild = React.useCallback(() => {
    clearCloseTimer();
  }, [clearCloseTimer]);

  if (children.length === 0) return <></>;
  return (
    <div className="flex flex-col gap-0.5">
      {children.map((child) => {
        const childHasChildren = Object.keys(child.children ?? {}).length > 0;
        const isSelected = selectedGroupPath === child.path;
        const isChildMenuOpen = openChildPath === child.path;
        const rowClassName = cn(
          "flex items-center rounded-md text-xs transition-colors",
          isSelected
            ? "bg-secondary text-foreground"
            : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
        );
        const selectChild = () => {
          onSelect(child.path);
          onClose();
        };
        const handlePointerEnter = () => {
          if (childHasChildren) {
            scheduleOpenChild(child.path);
          } else {
            scheduleCloseChild();
          }
        };
        const handlePopoverOpenChange = (open: boolean) => {
          clearTimers();
          if (open) {
            setOpenChildPath(child.path);
            return;
          }
          setOpenChildPath((current) => (
            current === child.path ? null : current
          ));
        };
        return (
          <Popover
            key={child.path}
            open={isChildMenuOpen}
            onOpenChange={handlePopoverOpenChange}
          >
            <PopoverAnchor asChild>
              <div
                className={rowClassName}
                onPointerEnter={handlePointerEnter}
                onPointerLeave={() => {
                  if (childHasChildren) scheduleCloseChild();
                }}
              >
                <button
                  type="button"
                  onClick={selectChild}
                  className="min-w-0 flex-1 truncate px-2 py-1.5 text-left"
                >
                  {child.name}
                </button>
                {childHasChildren && (
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      aria-label={child.name}
                      aria-haspopup="menu"
                      aria-expanded={isChildMenuOpen}
                      className="flex h-7 w-6 shrink-0 items-center justify-center rounded-md hover:bg-secondary"
                    >
                      <ChevronRight size={13} />
                    </button>
                  </PopoverTrigger>
                )}
              </div>
            </PopoverAnchor>
            {childHasChildren && (
              <VaultTreeGroupPopoverContent
                side="right"
                align="start"
                alignOffset={-TREE_GROUP_POPOVER_PADDING_PX}
                sideOffset={6}
                className="w-56 p-1"
                onPointerEnter={cancelCloseChild}
                onPointerLeave={scheduleCloseChild}
              >
                <VaultTreeGroupMenu
                  parent={child}
                  selectedGroupPath={selectedGroupPath}
                  sortMode={sortMode as HostTreeSortMode}
                  groupConfigs={groupConfigs}
                  onSelect={onSelect}
                  onClose={onClose}
                />
              </VaultTreeGroupPopoverContent>
            )}
          </Popover>
        );
      })}
    </div>
  );
}

export function VaultHostListSection({ ctx }: { ctx: VaultHostListSectionContext }) {
  const { Badge, Boolean, Button, cancelInlineGroupEdit, CheckSquare, ClipboardCopy, Clock, cn, commitInlineGroupRename, ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger, Copy, displayedGroups, displayedHosts, DistroAvatar, Edit2, FileSymlink, FolderPlus, FolderTree, getDropTargetClasses, getEffectiveHostDistro, groupConfigs, groupedDisplayHosts, handleCopyCredentials, handleCopyHostname, handleDuplicateHost, handleEditGroupConfig, handleEditHost, handleHostConnect, handleOpenHostBrowser, hostClickBehavior: hostClickBehaviorProp, handleUnmanageGroup, hasHostsSidePanel, hostListScrollRef, HostTreeView, isHostsSectionActive, isMultiSelectMode, lastPinnedId, LayoutGrid, managedGroupPaths, moveGroup, moveHostToGroup, moveHostsToGroup, onConnectRemoteDesktop, onDeleteHost, onOpenSystemRemoteDesktop, Pin, pinnedHosts, Plug, recentHosts, reorderGroup, reorderHost, sanitizeHost, search, selectedGroupPath, selectedGroupPaths, selectedHostIds, selectedTags, sessionCount, setDeleteTargetPath, setDragOverDropTarget, setGroupDragOverDropTarget, setIsDeleteGroupOpen, setIsMultiSelectMode = noopSetMultiSelectMode, setIsNewFolderOpen, setLastPinnedId, setNewFolderName, setSelectedGroupPath, setSelectedHostIds = noopSetSelectedHostIds, setTargetParentPath, shouldHideEmptyRootHostsSection, showRecentHosts, sortMode, Square, Star, startInlineDeleteGroup, startInlineNewGroup, startInlineRenameGroup, t, toggleGroupSelection, toggleHostPinned, toggleHostSelection, Trash2, treeExpandedState, treeViewGroupTree, treeViewHosts, viewMode, visibleDisplayedHosts } = ctx;
  const hostClickBehavior: HostClickBehavior = hostClickBehaviorProp === 'select' ? 'select' : 'connect';
  const multiSelectedGroupPaths: Set<string> = selectedGroupPaths ?? EMPTY_GROUP_PATH_SET;
  const [draggingHostIds, setDraggingHostIds] = React.useState<ReadonlySet<string> | null>(null);
  const draggingHostIdRef = React.useRef<string | null>(null);
  const lastPreviewReorderRef = React.useRef<string | null>(null);
  const treeViewRef = React.useRef<HostTreeViewHandle | null>(null);
  const tagStripRef = React.useRef<HTMLDivElement | null>(null);
  const tagRowRefs = React.useRef<
    Map<string, React.MutableRefObject<HTMLDivElement | null>>
  >(new Map());
  const [openTreeTagPath, setOpenTreeTagPath] = React.useState<string | null>(null);
  const [tagScrollEdges, setTagScrollEdges] = React.useState({ left: false, right: false });
  const prepareGridLayoutAnimation = useVaultGridLayoutAnimation(hostListScrollRef);
  const [focusedHostId, setFocusedHostId] = React.useState<string | null>(null);
  const [focusedGroupPath, setFocusedGroupPath] = React.useState<string | null>(null);
  const hostListFilterFocusKey = React.useMemo(
    () => getVaultTreeAutoExpandKey(search, selectedTags) ?? "",
    [search, selectedTags],
  );
  const [prevHostListFilterFocusKey, setPrevHostListFilterFocusKey] = React.useState(
    hostListFilterFocusKey,
  );
  // Clear keyboard/selection focus as soon as search or tags change so the
  // virtual list cannot steal DOM focus back from the search input on the
  // same commit (useEffect would run too late).
  if (hostListFilterFocusKey !== prevHostListFilterFocusKey) {
    setPrevHostListFilterFocusKey(hostListFilterFocusKey);
    setFocusedHostId(null);
    setFocusedGroupPath(null);
  }
  const hostCollectionLayoutKey = [
    displayedGroups.length,
    hasHostsSidePanel ? "panel" : "full",
    lastPinnedId ?? "",
    pinnedHosts.length,
    recentHosts.length,
    selectedGroupPath ?? "root",
    showRecentHosts ? "recent" : "hidden",
    sortMode,
    viewMode,
  ].join("|");

  // Stable wrappers so HostTreeView memo can skip parent vault re-renders.
  const handleTreeDeleteHost = React.useCallback(
    (host: Host) => {
      onDeleteHost(host.id);
    },
    [onDeleteHost],
  );
  const handleTreeGroupDropClasses = React.useCallback(
    (path: string) => getDropTargetClasses({ kind: "group", path }),
    [getDropTargetClasses],
  );
  const treeAutoExpandGroupsKey = React.useMemo(
    () => getVaultTreeAutoExpandKey(search, selectedTags),
    [search, selectedTags],
  );

  React.useEffect(() => {
    if (isMultiSelectMode) {
      setFocusedHostId(null);
      setFocusedGroupPath(null);
    }
  }, [isMultiSelectMode]);

  React.useEffect(() => {
    setFocusedHostId(null);
    setFocusedGroupPath(null);
  }, [selectedGroupPath, viewMode, hostClickBehavior]);

  const selectedTreeGroupNode = React.useMemo(
    () => (selectedGroupPath
      ? findGroupNodeByPath(treeViewGroupTree as GroupNode[], selectedGroupPath as string)
      : null),
    [selectedGroupPath, treeViewGroupTree],
  );

  // The tree tag row only lists the first level, so a deeper selection (kept
  // from the list view) highlights the branch that contains it.
  const activeTreeTagPath = React.useMemo(() => {
    if (!selectedGroupPath) return null;
    const topLevelPath = selectedGroupPath.split("/").filter((part) => part.length > 0)[0] ?? null;
    if (!topLevelPath) return null;
    const isTopLevel = (treeViewGroupTree as GroupNode[]).some(
      (node) => node.path === topLevelPath,
    );
    return isTopLevel ? topLevelPath : null;
  }, [selectedGroupPath, treeViewGroupTree]);

  const selectedTreeGroupBreadcrumb = React.useMemo(
    () => buildVaultTreeGroupBreadcrumb(
      treeViewGroupTree as GroupNode[],
      selectedGroupPath,
    ),
    [selectedGroupPath, treeViewGroupTree],
  );

  // The tree filter tag row only lists the groups that survive the current
  // search and tag filters, so a selection that no longer exists falls back
  // to "All" instead of showing an empty tree.
  React.useEffect(() => {
    if (viewMode !== "tree" || !selectedGroupPath) return;
    if (!findGroupNodeByPath(treeViewGroupTree as GroupNode[], selectedGroupPath as string)) {
      setSelectedGroupPath(null);
    }
  }, [selectedGroupPath, setSelectedGroupPath, treeViewGroupTree, viewMode]);

  React.useEffect(() => {
    if (viewMode !== "tree") setOpenTreeTagPath(null);
  }, [viewMode]);

  const updateTagScrollEdges = React.useCallback(() => {
    const element = tagStripRef.current;
    if (!element) {
      setTagScrollEdges((current) => (
        current.left || current.right ? { left: false, right: false } : current
      ));
      return;
    }
    const next = {
      left: element.scrollLeft > 1,
      right: element.scrollLeft + element.clientWidth < element.scrollWidth - 1,
    };
    setTagScrollEdges((current) => (
      current.left === next.left && current.right === next.right ? current : next
    ));
  }, []);

  React.useEffect(() => {
    const element = tagStripRef.current;
    updateTagScrollEdges();
    if (!element) return;
    const observer = new ResizeObserver(updateTagScrollEdges);
    observer.observe(element);
    return () => observer.disconnect();
  }, [updateTagScrollEdges, treeViewGroupTree, viewMode]);

  React.useEffect(() => {
    if (!activeTreeTagPath) return;
    const activeTag = Array.from(
      tagStripRef.current?.querySelectorAll<HTMLElement>("[data-vault-tree-tag]") ?? [],
    ).find((element) => element.dataset.vaultTreeTag === activeTreeTagPath);
    activeTag?.scrollIntoView({ block: "nearest", inline: "nearest" });
    updateTagScrollEdges();
  }, [activeTreeTagPath, updateTagScrollEdges]);

  const {
    marqueeRect,
    onPointerDown: onMarqueePointerDown,
    onClickCapture: onMarqueeClickCapture,
  } = useVaultHostMarquee({
    containerRef: hostListScrollRef,
    viewMode,
    isMultiSelectMode: Boolean(isMultiSelectMode),
    selectedHostIds: selectedHostIds ?? EMPTY_HOST_ID_SET,
    setIsMultiSelectMode,
    setSelectedHostIds,
  });

  const activateHost = React.useCallback((host: Host) => {
    const action = resolveHostActivateAction({
      behavior: hostClickBehavior,
      isMultiSelectMode,
      focusedHostId,
      hostId: host.id,
    });
    if (action === "toggle-multi") {
      toggleHostSelection(host.id);
      return;
    }
    if (action === "select") {
      setFocusedHostId(host.id);
      setFocusedGroupPath(null);
      return;
    }
    handleHostConnect(host);
  }, [focusedHostId, handleHostConnect, hostClickBehavior, isMultiSelectMode, toggleHostSelection]);

  const focusHost = React.useCallback((host: Host) => {
    setFocusedHostId(host.id);
    setFocusedGroupPath(null);
  }, []);
  const mainKeyboardHosts = groupedDisplayHosts
    ? groupedDisplayHosts.flatMap((group) => group.hosts)
    : visibleDisplayedHosts;
  const focusHostAndElement = (host: Host) => {
    focusHost(host);
    queueMicrotask(() => {
      const scrollElement = hostListScrollRef.current as HTMLElement | null;
      const element = [...(scrollElement?.querySelectorAll<HTMLElement>("[data-host-id]") ?? [])]
        .find((candidate) => candidate.dataset.hostId === host.id);
      element?.focus();
    });
  };
  const focusGroupAndElement = (group: GroupNode) => {
    setFocusedGroupPath(group.path);
    setFocusedHostId(null);
    queueMicrotask(() => {
      const scrollElement = hostListScrollRef.current as HTMLElement | null;
      const element = [...(scrollElement?.querySelectorAll<HTMLElement>("[data-group-path]") ?? [])]
        .find((candidate) => candidate.dataset.groupPath === group.path);
      element?.focus();
    });
  };
  const keyboardHostSections = [
    {
      key: "pinned",
      hasItems: pinnedHosts.length > 0,
      focusEdge: (direction: "previous" | "next") => focusHostAndElement(
        direction === "next" ? pinnedHosts[0] : pinnedHosts.at(-1)!,
      ),
    },
    {
      key: "recent",
      hasItems: showRecentHosts && recentHosts.length > 0,
      focusEdge: (direction: "previous" | "next") => focusHostAndElement(
        direction === "next" ? recentHosts[0] : recentHosts.at(-1)!,
      ),
    },
    {
      key: "groups",
      hasItems: displayedGroups.length > 0,
      focusEdge: (direction: "previous" | "next") => focusGroupAndElement(
        direction === "next" ? displayedGroups[0] : displayedGroups.at(-1)!,
      ),
    },
    {
      key: "main",
      hasItems: mainKeyboardHosts.length > 0,
      focusEdge: (direction: "previous" | "next") => focusHostAndElement(
        direction === "next" ? mainKeyboardHosts[0] : mainKeyboardHosts.at(-1)!,
      ),
    },
  ];
  const navigateHostSection = (
    sectionKey: "pinned" | "recent" | "groups" | "main",
    direction: "previous" | "next",
  ) => {
    const currentSectionIndex = keyboardHostSections.findIndex((section) => section.key === sectionKey);
    const step = direction === "next" ? 1 : -1;
    let sectionIndex = currentSectionIndex + step;
    while (sectionIndex >= 0 && sectionIndex < keyboardHostSections.length) {
      const section = keyboardHostSections[sectionIndex];
      if (section.hasItems) {
        section.focusEdge(direction);
        return;
      }
      sectionIndex += step;
    }
  };
  const initialKeyboardHostId = pinnedHosts[0]?.id
    ?? (showRecentHosts ? recentHosts[0]?.id : undefined)
    ?? groupedDisplayHosts?.[0]?.hosts[0]?.id
    ?? visibleDisplayedHosts[0]?.id;
  const focusedHostIsVisible = Boolean(
    focusedHostId
    && [
      ...pinnedHosts,
      ...(showRecentHosts ? recentHosts : []),
      ...mainKeyboardHosts,
    ].some((host) => host.id === focusedHostId),
  );
  const getHostTabIndex = (hostId: string) => (
    (focusedHostIsVisible ? focusedHostId === hostId : initialKeyboardHostId === hostId) ? 0 : -1
  );
  const initialKeyboardGroupPath = displayedGroups[0]?.path;
  const focusedGroupIsVisible = Boolean(
    focusedGroupPath && displayedGroups.some((group) => group.path === focusedGroupPath),
  );
  const getGroupTabIndex = (groupPath: string) => (
    (focusedGroupIsVisible ? focusedGroupPath === groupPath : initialKeyboardGroupPath === groupPath)
      ? 0
      : -1
  );
  const isHostFocusSelected = (hostId: string) => (
    isHostClickFocusSelected({
      behavior: hostClickBehavior,
      isMultiSelectMode,
      focusedHostId,
      hostId,
    })
  );
  const isGroupFocusSelected = (groupPath: string) => (
    hostClickBehavior === "select" && !isMultiSelectMode && focusedGroupPath === groupPath
  );

  const activateGroup = React.useCallback((groupPath: string) => {
    if (isMultiSelectMode) {
      toggleGroupSelection(groupPath);
      return;
    }
    const action = resolveGroupActivateAction({
      behavior: hostClickBehavior,
      focusedGroupPath,
      groupPath,
    });
    if (action === "select") {
      setFocusedGroupPath(groupPath);
      setFocusedHostId(null);
      return;
    }
    setSelectedGroupPath(groupPath);
  }, [focusedGroupPath, hostClickBehavior, isMultiSelectMode, setSelectedGroupPath, toggleGroupSelection]);

  const handleHostListClick = React.useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target;
    const clickedWithinHostList = target instanceof Node
      && event.currentTarget.contains(target);
    const clickedHostOrGroup = target instanceof Element
      && !!target.closest("[data-host-id], [data-group-path]");
    if (!shouldClearHostFocusOnBackgroundClick({
      behavior: hostClickBehavior,
      isMultiSelectMode,
      clickedWithinHostList,
      clickedHostOrGroup,
    })) return;
    setFocusedHostId(null);
    setFocusedGroupPath(null);
  }, [hostClickBehavior, isMultiSelectMode]);


  const resetHostDragState = React.useCallback(() => {
    draggingHostIdRef.current = null;
    setDraggingHostIds(null);
    lastPreviewReorderRef.current = null;
    setDragOverDropTarget(null);
  }, [setDragOverDropTarget]);

  const handleHostDragStart = React.useCallback((e: React.DragEvent, hostId: string) => {
    const ids = beginVaultHostCardDrag({
      dataTransfer: e.dataTransfer,
      hostId,
      isMultiSelectMode: !!isMultiSelectMode,
      selectedHostIds,
      countLabel: (count) => t("vault.hosts.dragSelectionCount", { count }),
    });
    if (!ids) {
      e.preventDefault();
      return;
    }
    draggingHostIdRef.current = hostId;
    setDraggingHostIds(new Set(ids));
    lastPreviewReorderRef.current = null;

    // Grid preview reorder can move the card into another virtual row, and rows
    // are separate React parents, so the source node gets unmounted mid-drag.
    // A detached node no longer bubbles dragend up to the container handler, so
    // bind the cleanup natively on the node itself - it still receives dragend.
    const sourceNode = e.currentTarget as HTMLElement;
    const handleNativeDragEnd = () => {
      sourceNode.removeEventListener("dragend", handleNativeDragEnd);
      clearVaultDropIndicator();
      resetHostDragState();
    };
    sourceNode.addEventListener("dragend", handleNativeDragEnd);
  }, [isMultiSelectMode, resetHostDragState, selectedHostIds, t]);

  const renderHostEditButton = (host: any, compact = false) => (
    <Button
      variant="ghost"
      size="icon"
      aria-label={`Edit ${host.label || "host"}`}
      data-vault-host-edit-button={host.id}
      className={cn(
        "opacity-0 group-hover:opacity-100 transition-opacity shrink-0",
        compact ? "h-6 w-6" : "h-8 w-8",
      )}
      onClick={(e: React.MouseEvent) => {
        e.stopPropagation();
        handleEditHost(host);
      }}
    >
      <Edit2 size={compact ? 13 : 14} />
    </Button>
  );

  const hostCardPrimitives: VaultHostCardPrimitives = {
    Badge,
    CheckSquare,
    ClipboardCopy,
    cn,
    ContextMenu,
    ContextMenuContent,
    ContextMenuItem,
    ContextMenuTrigger,
    Copy,
    DistroAvatar,
    Edit2,
    Pin,
    Plug,
    Square,
    Star,
    Trash2,
  };

  const renderHostCard = (
    host: Host,
    section: VaultHostCardSection,
    gridItemKey: string,
  ) => (
    <VaultHostCard
      key={host.id}
      host={host}
      section={section}
      gridItemKey={gridItemKey}
      viewMode={viewMode}
      isMultiSelectMode={Boolean(isMultiSelectMode)}
      selectedHostIds={selectedHostIds}
      draggingHostIds={draggingHostIds}
      isFocusSelected={isHostFocusSelected(host.id)}
      tabIndex={getHostTabIndex(host.id)}
      isPopInAnimated={section === "pinned" && lastPinnedId === host.id}
      onPopInAnimationEnd={section === "pinned"
        ? () => {
            if (lastPinnedId === host.id) setLastPinnedId(null);
          }
        : undefined}
      sanitizeHost={sanitizeHost}
      getEffectiveHostDistro={getEffectiveHostDistro}
      renderEditButton={renderHostEditButton}
      onDragStart={handleHostDragStart}
      enterConnects={!isMultiSelectMode && (hostClickBehavior === "connect" || focusedHostId === host.id)}
      onActivate={activateHost}
      onConnect={handleHostConnect}
      onConnectRemoteDesktop={onConnectRemoteDesktop}
      onOpenSystemRemoteDesktop={onOpenSystemRemoteDesktop}
      onOpenBrowser={handleOpenHostBrowser}
      onEdit={handleEditHost}
      onDuplicate={handleDuplicateHost}
      onCopyHostname={handleCopyHostname}
      onCopyCredentials={handleCopyCredentials}
      onTogglePinned={toggleHostPinned}
      onDelete={onDeleteHost}
      t={t}
      primitives={hostCardPrimitives}
    />
  );

  const renderGroupEditButton = (groupPath: string, compact = false) => (
    <Button
      variant="ghost"
      size="icon"
      aria-label={`Edit ${groupPath || "group"}`}
      data-vault-group-edit-button={groupPath}
      className={cn(
        "opacity-0 group-hover:opacity-100 transition-opacity shrink-0",
        compact ? "h-6 w-6" : "h-8 w-8",
      )}
      onClick={(e: React.MouseEvent) => {
        e.stopPropagation();
        handleEditGroupConfig(groupPath);
      }}
    >
      <Edit2 size={compact ? 13 : 14} />
    </Button>
  );

  return (
    <div
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col",
        !isHostsSectionActive && "hidden",
      )}
    >
      <div
        data-vault-host-header="true"
        className="shrink-0 px-4"
      >
          <div className="flex min-h-9 items-center gap-2 border-b border-border/60 py-1.5">
            <h3 className="shrink-0 text-sm font-semibold text-muted-foreground">
              {t("vault.nav.hosts")}
            </h3>
            {viewMode === "tree" && (
              <TooltipProvider delayDuration={200}>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        aria-label={t("vault.tree.expandAll")}
                        onClick={() => treeViewRef.current?.expandAll()}
                      >
                        <Expand size={14} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t("vault.tree.expandAll")}</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        aria-label={t("vault.tree.collapseAll")}
                        onClick={() => treeViewRef.current?.collapseAll()}
                      >
                        <Minimize2 size={14} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t("vault.tree.collapseAll")}</TooltipContent>
                  </Tooltip>
                </div>
              </TooltipProvider>
            )}
            {treeViewGroupTree.length > 0 && (
              <div className="relative min-w-0 flex-1">
                <div
                  ref={tagStripRef}
                  onScroll={updateTagScrollEdges}
                  className="flex items-center gap-1 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedGroupPath(null);
                      setOpenTreeTagPath(null);
                    }}
                    className={cn(
                      "h-6 shrink-0 rounded-md px-2 text-xs font-medium transition-colors",
                      !selectedGroupPath
                        ? "bg-primary/15 text-primary"
                        : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
                    )}
                  >
                    {t("vault.tree.groupFilterAll")}
                  </button>
                  {(treeViewGroupTree as GroupNode[]).map((node) => {
                    const isActive = activeTreeTagPath === node.path;
                    const hasChildren = viewMode === "tree"
                      && Object.keys(node.children ?? {}).length > 0;
                    const isMenuOpen = hasChildren && openTreeTagPath === node.path;
                    const label = isActive && selectedTreeGroupBreadcrumb
                      ? selectedTreeGroupBreadcrumb
                      : node.name;
                    const selectGroup = () => {
                      setSelectedGroupPath(node.path);
                      setOpenTreeTagPath(null);
                    };
                    let rowAnchorRef = tagRowRefs.current.get(node.path);
                    if (!rowAnchorRef) {
                      rowAnchorRef = { current: null };
                      tagRowRefs.current.set(node.path, rowAnchorRef);
                    }
                    return (
                      <ContextMenu key={node.path}>
                        <ContextMenuTrigger asChild>
                          <div
                            ref={rowAnchorRef}
                            className={cn(
                              "flex h-6 shrink-0 items-center rounded-md text-xs transition-colors",
                              isActive
                                ? "bg-primary/15 text-primary"
                                : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
                            )}
                          >
                            <button
                              type="button"
                              title={label}
                              data-vault-tree-tag={node.path}
                              onClick={selectGroup}
                              className="h-full max-w-[240px] truncate rounded-l-md pl-2 pr-1 text-left"
                            >
                              {label}
                            </button>
                            {hasChildren && (
                              <Popover
                                open={isMenuOpen}
                                onOpenChange={(open) => {
                                  setOpenTreeTagPath((current) => {
                                    if (open) return node.path;
                                    return current === node.path ? null : current;
                                  });
                                }}
                              >
                                <PopoverTrigger asChild>
                                  <button
                                    type="button"
                                    aria-label={node.name}
                                    aria-haspopup="menu"
                                    aria-expanded={isMenuOpen}
                                    className="flex h-full shrink-0 items-center rounded-r-md pl-0.5 pr-1.5"
                                  >
                                    <ChevronDown
                                      size={12}
                                      className={cn(
                                        "shrink-0 transition-transform",
                                        isMenuOpen && "rotate-180",
                                      )}
                                    />
                                  </button>
                                </PopoverTrigger>
                                <PopoverAnchor virtualRef={rowAnchorRef} />
                                <VaultTreeGroupPopoverContent
                                  align="start"
                                  sideOffset={6}
                                  className="w-56 p-1"
                                >
                                  <VaultTreeGroupMenu
                                    parent={node}
                                    selectedGroupPath={selectedGroupPath}
                                    sortMode={sortMode as HostTreeSortMode}
                                    groupConfigs={groupConfigs}
                                    onSelect={setSelectedGroupPath}
                                    onClose={() => setOpenTreeTagPath(null)}
                                  />
                                </VaultTreeGroupPopoverContent>
                              </Popover>
                            )}
                          </div>
                        </ContextMenuTrigger>
                        <ContextMenuContent>
                          <ContextMenuItem
                            onClick={() => {
                              setTargetParentPath(node.path);
                              setNewFolderName("");
                              setIsNewFolderOpen(true);
                            }}
                          >
                            <FolderPlus className="mr-2 h-4 w-4" />
                            {t("vault.groups.newSubgroup")}
                          </ContextMenuItem>
                          <ContextMenuItem
                            onClick={() => handleEditGroupConfig(node.path)}
                          >
                            <Edit2 className="mr-2 h-4 w-4" />
                            {t("vault.groups.settings")}
                          </ContextMenuItem>
                          <ContextMenuItem
                            className="text-destructive focus:text-destructive"
                            onClick={() => {
                              setDeleteTargetPath(node.path);
                              setIsDeleteGroupOpen(true);
                            }}
                          >
                            <Trash2 className="mr-2 h-4 w-4" />
                            {t("vault.groups.delete")}
                          </ContextMenuItem>
                        </ContextMenuContent>
                      </ContextMenu>
                    );
                  })}
                </div>
                {tagScrollEdges.left && (
                  <div className="pointer-events-none absolute inset-y-0 left-0 w-5 bg-gradient-to-r from-background to-transparent" />
                )}
                {tagScrollEdges.right && (
                  <div className="pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-background to-transparent" />
                )}
              </div>
            )}
            <div className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              <span className={cn(viewMode === "tree" && "hidden md:inline")}>
                {t("vault.hosts.header.entries", {
                  count: viewMode === "tree"
                    ? (selectedTreeGroupNode
                      ? selectedTreeGroupNode.totalHostCount ?? selectedTreeGroupNode.hosts.length
                      : treeViewHosts.length)
                    : visibleDisplayedHosts.length,
                })}
              </span>
              <div className={cn(
                "rounded-md border border-border/70 bg-secondary/80 px-2 py-1 text-[11px]",
                viewMode === "tree" && "hidden md:block",
              )}>
                {t("vault.hosts.header.live", { count: sessionCount })}
              </div>
            </div>
          </div>
      </div>
      <div
          ref={hostListScrollRef}
          className={cn(
            "relative min-h-0 flex-1 overflow-auto px-4 pb-4 [&>:not([data-vault-marquee])~:not([data-vault-marquee])]:mt-3",
            viewMode === "tree" ? "pt-1.5" : "pt-0",
            marqueeRect && "select-none",
          )}
          data-section="vault-host-list"
          onClick={handleHostListClick}
          onClickCapture={onMarqueeClickCapture}
          onPointerDown={onMarqueePointerDown}
          onDragOverCapture={(e) => {
            const target = (e.target as Element | null)?.closest("[data-host-id], [data-group-path]");
            if (hasVaultDragType(e.dataTransfer, VAULT_HOST_DRAG_IDS)) {
              const groupTarget = target instanceof HTMLElement && target.hasAttribute("data-group-path");
              if (!groupTarget) return;
            }
            if (target) e.preventDefault();
            if (!(target instanceof HTMLElement)) return;
            const draggedGroupPath = e.dataTransfer.getData("group-path");
            const isDraggingGroup = hasVaultDragType(e.dataTransfer, "group-path");
            const targetGroupPath = target.getAttribute("data-group-path");
            if (isDraggingGroup && targetGroupPath && draggedGroupPath !== targetGroupPath) {
              const intent = getVaultDropIntent(target, e.clientX, e.clientY, viewMode === "grid");
              if (intent === "inside") {
                clearVaultDropIndicator();
                return;
              }
              markVaultDropIndicator(target, intent, viewMode === "grid" ? "x" : "y");
              return;
            }
            if (viewMode !== "grid") {
              markVaultDropIndicator(target, getVaultDropPosition(target, e.clientX, e.clientY));
              return;
            }

            const draggedHostId = draggingHostIdRef.current || e.dataTransfer.getData("host-id");
            const targetHostId = target.getAttribute("data-host-id");
            if (!draggedHostId || !targetHostId || draggedHostId === targetHostId) return;

            const position = getVaultDropPosition(target, e.clientX, e.clientY, true);
            const previewKey = `${draggedHostId}:${targetHostId}:${position}`;
            if (lastPreviewReorderRef.current === previewKey) return;

            prepareGridLayoutAnimation();
            lastPreviewReorderRef.current = previewKey;
            reorderHost(draggedHostId, targetHostId, position);
          }}
          onDragOver={(e) => {
            const target = (e.target as Element | null)?.closest("[data-host-id], [data-group-path]");
            if (hasVaultDragType(e.dataTransfer, VAULT_HOST_DRAG_IDS)) {
              const groupTarget = target instanceof HTMLElement && target.hasAttribute("data-group-path");
              if (!groupTarget) return;
            }
            if (!(target instanceof HTMLElement) || viewMode === "grid") return;
            const draggedGroupPath = e.dataTransfer.getData("group-path");
            const isDraggingGroup = hasVaultDragType(e.dataTransfer, "group-path");
            const targetGroupPath = target.getAttribute("data-group-path");
            if (isDraggingGroup && targetGroupPath && draggedGroupPath !== targetGroupPath) {
              const intent = getVaultDropIntent(target, e.clientX, e.clientY, false);
              if (intent === "inside") {
                clearVaultDropIndicator();
                return;
              }
              markVaultDropIndicator(target, intent);
              return;
            }
            markVaultDropIndicator(target, getVaultDropPosition(target, e.clientX, e.clientY));
          }}
          onDropCapture={(e) => {
            clearVaultDropIndicator();
            const draggedHostId = e.dataTransfer.getData("host-id");
            const draggedGroupPath = e.dataTransfer.getData("group-path");
            const target = (e.target as Element | null)?.closest("[data-host-id], [data-group-path]");
            // Always clear the dimmed drag styling: in grid view the live preview
            // reorder can leave the dragged card itself under the cursor, which
            // used to fall through every branch below without resetting.
            if (draggedHostId) resetHostDragState();
            if (!(target instanceof HTMLElement)) return;
            const targetHostId = target.getAttribute("data-host-id");
            const targetGroupPath = target.getAttribute("data-group-path");
            if (
              draggedHostId
              && targetHostId
              && draggedHostId !== targetHostId
              && !hasVaultDragType(e.dataTransfer, VAULT_HOST_DRAG_IDS)
            ) {
              e.preventDefault();
              e.stopPropagation();
              const position = getVaultDropPosition(target, e.clientX, e.clientY, viewMode === "grid");
              const previewKey = `${draggedHostId}:${targetHostId}:${position}`;
              if (viewMode !== "grid" || lastPreviewReorderRef.current !== previewKey) {
                prepareGridLayoutAnimation();
                reorderHost(draggedHostId, targetHostId, position);
              }
              resetHostDragState();
              return;
            }
            if (draggedGroupPath && targetGroupPath && draggedGroupPath !== targetGroupPath) {
              const intent = getVaultDropIntent(target, e.clientX, e.clientY, viewMode === "grid");
              if (intent === "inside") return;
              prepareGridLayoutAnimation();
              const handled = reorderGroup(draggedGroupPath, targetGroupPath, intent);
              if (handled) {
                e.preventDefault();
                e.stopPropagation();
              }
            }
          }}
          onDragEndCapture={() => {
            clearVaultDropIndicator();
            resetHostDragState();
          }}
        >
          {marqueeRect && (
            <div
              data-vault-marquee="true"
              aria-hidden="true"
              className="pointer-events-none absolute z-20 border border-primary/80 bg-primary/15"
              style={{
                left: marqueeRect.left,
                top: marqueeRect.top,
                width: marqueeRect.right - marqueeRect.left,
                height: marqueeRect.bottom - marqueeRect.top,
              }}
            />
          )}
                  {/* Pinned hosts section - only at root level */}
                  {viewMode !== "tree" && !selectedGroupPath && pinnedHosts.length > 0 && (
                    <section className="space-y-2 mb-4">
                      <h3 className="text-sm font-semibold text-muted-foreground inline-flex items-center gap-1.5">
                        <Pin size={14} className="shrink-0 -translate-y-[1px]" />
                        {t("vault.hosts.pinned")}
                      </h3>
                      <VirtualizedHostCollection<Host>
                        items={pinnedHosts}
                        itemKey={(host) => host.id}
                        scrollRef={hostListScrollRef}
                        viewMode={viewMode}
                        layoutKey={`pinned:${hostCollectionLayoutKey}`}
                        ariaLabel={t("vault.hosts.pinned")}
                        onActiveItemChange={focusHost}
                        activeItemKey={focusedHostId}
                        onBoundaryNavigation={(direction) => navigateHostSection("pinned", direction)}
                        renderItem={(host) => renderHostCard(host, "pinned", `pinned:${host.id}`)}
                      />
                    </section>
                  )}
                  {/* Recently Connected section - only at root level, toggleable */}
                  {viewMode !== "tree" && !selectedGroupPath && showRecentHosts && recentHosts.length > 0 && (
                    <section className="space-y-2 mb-4">
                      <h3 className="text-sm font-semibold text-muted-foreground inline-flex items-center gap-1.5">
                        <Clock size={14} className="shrink-0 -translate-y-[1px]" />
                        {t("vault.hosts.recentlyConnected")}
                      </h3>
                      <VirtualizedHostCollection<Host>
                        items={recentHosts}
                        itemKey={(host) => host.id}
                        scrollRef={hostListScrollRef}
                        viewMode={viewMode}
                        layoutKey={`recent:${hostCollectionLayoutKey}`}
                        ariaLabel={t("vault.hosts.recentlyConnected")}
                        onActiveItemChange={focusHost}
                        activeItemKey={focusedHostId}
                        onBoundaryNavigation={(direction) => navigateHostSection("recent", direction)}
                        renderItem={(host) => renderHostCard(host, "recent", `recent:${host.id}`)}
                      />
                    </section>
                  )}
                  {viewMode !== "tree" && displayedGroups.length > 0 && (
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-muted-foreground">
                        {t("vault.groups.title")}
                      </h3>
                      <div className="text-xs text-muted-foreground">
                        {t("vault.groups.total", { count: displayedGroups.length })}
                      </div>
                    </div>
                  )}
                  {viewMode !== "tree" && (
                    <VirtualizedHostCollection<GroupNode>
                      items={displayedGroups}
                      itemKey={(node) => node.path}
                      scrollRef={hostListScrollRef}
                      viewMode={viewMode}
                      layoutKey={`groups:${hostCollectionLayoutKey}`}
                      ariaLabel={t("vault.groups.title")}
                      activeItemKey={focusedGroupIsVisible ? focusedGroupPath : null}
                      onActiveItemChange={(node) => {
                        setFocusedGroupPath(node.path);
                        setFocusedHostId(null);
                      }}
                      onBoundaryNavigation={(direction) => navigateHostSection("groups", direction)}
                      onDragOver={(e) => {
                        e.preventDefault();
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (handleVaultHostDropToGroup({
                          dataTransfer: e.dataTransfer,
                          groupPath: selectedGroupPath,
                          moveHostToGroup,
                          moveHostsToGroup,
                          resetHostDragState,
                        })) return;
                        const groupPath = e.dataTransfer.getData("group-path");
                        if (groupPath && selectedGroupPath !== null)
                          moveGroup(groupPath, selectedGroupPath);
                      }}
                      renderItem={(node) => (
                        <ContextMenu key={node.path}>
                          <ContextMenuTrigger asChild>
                            <div
                              className={cn(
                                "vault-drop-indicator-row group cursor-pointer transition-colors duration-150",
                                viewMode === "grid"
                                  ? cn(
                                    "soft-card elevate rounded-xl h-[68px] px-3 py-2 will-change-transform transition-[box-shadow,border-color,background-color] duration-150",
                                    hostCardFocusClassName(
                                      "grid",
                                      isGroupFocusSelected(node.path) || multiSelectedGroupPaths.has(node.path),
                                    ),
                                  )
                                  : cn(
                                    "h-14 px-2 py-2 rounded-lg transition-colors",
                                    isGroupFocusSelected(node.path) || multiSelectedGroupPaths.has(node.path)
                                      ? hostCardFocusClassName("list", true)
                                      : "hover:bg-secondary/60",
                                  ),
                                getDropTargetClasses({ kind: "group", path: node.path }),
                              )}
                              data-group-path={node.path}
                              data-vault-grid-item={`group:${node.path}`}
                              data-vault-focus-target
                              role={isMultiSelectMode ? "checkbox" : "button"}
                              aria-checked={isMultiSelectMode
                                ? multiSelectedGroupPaths.has(node.path)
                                : undefined}
                              tabIndex={getGroupTabIndex(node.path)}
                              draggable={!isMultiSelectMode}
                              onDragStart={(e) =>
                                e.dataTransfer.setData("group-path", node.path)
                              }
                              onDoubleClick={() => {
                                if (!isMultiSelectMode) setSelectedGroupPath(node.path);
                              }}
                              onClick={() => activateGroup(node.path)}
                              onKeyDown={(event) => {
                                if (event.key !== "Enter" && event.key !== " ") return;
                                event.preventDefault();
                                activateGroup(node.path);
                              }}
                              onDragOver={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                if (hasVaultDragType(e.dataTransfer, "group-path")) {
                                  const intent = getVaultDropIntent(e.currentTarget, e.clientX, e.clientY, viewMode === "grid");
                                  if (intent !== "inside") {
                                    setDragOverDropTarget((current) =>
                                      current?.kind === "group" && current.path === node.path ? null : current,
                                    );
                                    return;
                                  }
                                }
                                setDragOverDropTarget({ kind: "group", path: node.path });
                              }}
                              onDragLeave={(e) => {
                                const nextTarget = e.relatedTarget;
                                if (isRelatedTargetInside(e.currentTarget, nextTarget)) {
                                  return;
                                }
                                setDragOverDropTarget((current) =>
                                  current?.kind === "group" && current.path === node.path ? null : current,
                                );
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setDragOverDropTarget(null);
                                if (handleVaultHostDropToGroup({
                                  dataTransfer: e.dataTransfer,
                                  groupPath: node.path,
                                  moveHostToGroup,
                                  moveHostsToGroup,
                                  resetHostDragState,
                                })) return;
                                const groupPath =
                                  e.dataTransfer.getData("group-path");
                                if (groupPath) {
                                  const intent = getVaultDropIntent(e.currentTarget, e.clientX, e.clientY, viewMode === "grid");
                                  if (intent === "inside") moveGroup(groupPath, node.path);
                                }
                              }}
                            >
                              <div className="flex items-center gap-3 h-full">
                                <VaultEntityIcon
                                  className={vaultPrimaryIconClass}
                                  icon={isMultiSelectMode
                                    ? multiSelectedGroupPaths.has(node.path)
                                      ? <CheckSquare size={20} />
                                      : <Square size={20} />
                                    : <FolderTree size={20} />}
                                />
                                <div className="flex-1 min-w-0">
                                  <div className="text-sm font-semibold flex items-center gap-1.5 min-w-0">
                                    <span className="truncate">{node.name}</span>
                                    <HostNotesIndicator notes={groupConfigs.find((config) => config.path === node.path)?.notes} label="Group notes" />
                                    {!isMultiSelectMode && viewMode !== "grid" && renderGroupEditButton(node.path, true)}
                                    {managedGroupPaths.has(node.path) && (
                                      <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-primary/15 text-primary shrink-0">
                                        <FileSymlink size={10} />
                                        Managed
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground">
                                    {t("vault.groups.hostsCount", { count: node.totalHostCount ?? node.hosts.length })}
                                  </div>
                                </div>
                                {!isMultiSelectMode && viewMode === "grid" && renderGroupEditButton(node.path)}
                              </div>
                            </div>
                          </ContextMenuTrigger>
                          <ContextMenuContent>
                            <ContextMenuItem
                              onClick={() => {
                                setTargetParentPath(node.path);
                                setNewFolderName("");
                                setIsNewFolderOpen(true);
                              }}
                            >
                              <FolderPlus className="mr-2 h-4 w-4" /> {t("vault.groups.newSubgroup")}
                            </ContextMenuItem>
                            <ContextMenuItem
                              onClick={() => handleEditGroupConfig(node.path)}
                            >
                              <Edit2 className="mr-2 h-4 w-4" /> {t("vault.groups.settings")}
                            </ContextMenuItem>
                            <ContextMenuItem
                              className="text-destructive"
                              onClick={() => {
                                setDeleteTargetPath(node.path);
                                setIsDeleteGroupOpen(true);
                              }}
                            >
                              <Trash2 className="mr-2 h-4 w-4" /> {t("vault.groups.delete")}
                            </ContextMenuItem>
                          </ContextMenuContent>
                        </ContextMenu>
                      )}
                    />
                  )}

                {!shouldHideEmptyRootHostsSection && (
                <section className="space-y-2">
                  {viewMode === "tree" ? (
                    <HostTreeView
                      ref={treeViewRef}
                      groupTree={treeViewGroupTree}
                      hosts={treeViewHosts}
                      selectedGroupPath={selectedGroupPath}
                      sortMode={sortMode}
                      expandedPaths={treeExpandedState.expandedPaths}
                      onTogglePath={treeExpandedState.togglePath}
                      onExpandAll={treeExpandedState.expandAll}
                      onCollapseAll={treeExpandedState.collapseAll}
                      onExpandPaths={treeExpandedState.expandPaths}
                      onCollapsePaths={treeExpandedState.collapsePaths}
                      onConnect={handleHostConnect}
                      onConnectRemoteDesktop={onConnectRemoteDesktop}
                      onOpenSystemRemoteDesktop={onOpenSystemRemoteDesktop}
                      onOpenBrowser={handleOpenHostBrowser}
                      onEditHost={handleEditHost}
                      onDuplicateHost={handleDuplicateHost}
                      onDeleteHost={handleTreeDeleteHost}
                      onCopyCredentials={handleCopyCredentials}
                      onCopyHostname={handleCopyHostname}

                      onNewGroup={startInlineNewGroup}
                      onRenameGroup={startInlineRenameGroup}
                      onEditGroup={handleEditGroupConfig}
                      commitInlineGroupRename={commitInlineGroupRename}
                      cancelInlineGroupEdit={cancelInlineGroupEdit}
                      onDeleteGroup={startInlineDeleteGroup}
                      moveHostToGroup={moveHostToGroup}
                      moveHostsToGroup={moveHostsToGroup}
                      moveGroup={moveGroup}
                      managedGroupPaths={managedGroupPaths}
                      onUnmanageGroup={handleUnmanageGroup}
                      isMultiSelectMode={isMultiSelectMode}
                      selectedHostIds={selectedHostIds}
                      selectedGroupPaths={multiSelectedGroupPaths}
                      toggleHostSelection={toggleHostSelection}
                      toggleGroupSelection={toggleGroupSelection}
                      hostClickBehavior={hostClickBehavior}
                      focusedHostId={focusedHostId}
                      onFocusHost={setFocusedHostId}
                      focusedGroupPath={focusedGroupPath}
                      onFocusGroup={setFocusedGroupPath}
                      getDropTargetClasses={handleTreeGroupDropClasses}
                      setDragOverDropTarget={setGroupDragOverDropTarget}
                      groupConfigs={groupConfigs}
                      scrollRef={hostListScrollRef}
                      autoExpandGroupsKey={treeAutoExpandGroupsKey}
                    />
	                  ) : sortMode === "group" && groupedDisplayHosts ? (
	                    <>
	                        <VirtualizedGroupedHostCollection<Host>
	                          groups={groupedDisplayHosts}
	                              itemKey={(host) => host.id}
	                              scrollRef={hostListScrollRef}
	                              viewMode={viewMode}
	                              layoutKey={hostCollectionLayoutKey}
	                              ariaLabel={t("vault.nav.hosts")}
	                              onActiveItemChange={focusHost}
	                              activeItemKey={focusedHostId}
	                              onBoundaryNavigation={(direction) => navigateHostSection("main", direction)}
	                              renderGroupHeader={(group) => (
	                                <div className="flex w-full items-center gap-2 border-b border-border/40 pb-2">
	                                  <FolderTree size={14} className="text-muted-foreground" />
	                                  <span className="text-sm font-medium text-muted-foreground">
	                                    {group.name || t("vault.groups.ungrouped")}
	                                  </span>
	                                  <span className="text-xs text-muted-foreground/60">
	                                    ({group.hosts.length})
	                                  </span>
	                                </div>
	                              )}
	                              renderItem={(host: Host, group) =>
	                                renderHostCard(host, "grouped", `grouped:${group.name || "__ungrouped__"}:${host.id}`)
	                              }
	                            />
	                        {groupedDisplayHosts.length === 0 && (
	                          <div className="col-span-full flex flex-col items-center justify-center py-24 text-muted-foreground">
	                            <div className="h-16 w-16 rounded-2xl bg-secondary/80 flex items-center justify-center mb-4">
	                              <LayoutGrid size={32} className="opacity-60" />
	                            </div>
	                            <h3 className="text-lg font-semibold text-foreground mb-2">
	                              {t('vault.hosts.empty.title')}
                            </h3>
                            <p className="text-sm text-center max-w-sm">
                              {t('vault.hosts.empty.desc')}
                            </p>
	                          </div>
	                        )}
	                    </>
                  ) : (
                    <>
                      <VirtualizedHostCollection<Host>
                        items={visibleDisplayedHosts}
                        itemKey={(host) => host.id}
                        scrollRef={hostListScrollRef}
                        viewMode={viewMode}
                        layoutKey={hostCollectionLayoutKey}
                        ariaLabel={t("vault.nav.hosts")}
                        onActiveItemChange={focusHost}
                        activeItemKey={focusedHostId}
                        onBoundaryNavigation={(direction) => navigateHostSection("main", direction)}
                        renderItem={(host: Host) => renderHostCard(host, "main", `main:${host.id}`)}
                      />
                      {displayedHosts.length === 0 && (
                        <div className="col-span-full flex flex-col items-center justify-center py-24 text-muted-foreground">
                          <div className="h-16 w-16 rounded-2xl bg-secondary/80 flex items-center justify-center mb-4">
                            <LayoutGrid size={32} className="opacity-60" />
                          </div>
                          <h3 className="text-lg font-semibold text-foreground mb-2">
                            {t('vault.hosts.empty.title')}
                          </h3>
                          <p className="text-sm text-center max-w-sm">
                            {t('vault.hosts.empty.desc')}
                          </p>
                        </div>
                      )}
                    </>
                  )}
                </section>
                )}
      </div>
    </div>
  );
}
