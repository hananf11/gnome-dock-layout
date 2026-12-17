/*
 * Dock Layout — automatically consolidate windows when a dock or external
 * monitor is disconnected, and restore them when it is reconnected.
 *
 * SPDX-License-Identifier: MIT
 */

const { Meta, GLib } = imports.gi;
const Main = imports.ui.main;

/* How often the window -> monitor/workspace mapping is refreshed. The
 * snapshot must exist *before* a monitor change, because Mutter has already
 * moved windows onto the remaining monitor by the time 'monitors-changed'
 * fires. */
const SNAPSHOT_INTERVAL_S = 2;

let _monitorsChangedId = null;
let _snapshotTimerId = null;
let _lastSigs = null;        /* monitor geometry signatures at last check */
let _lastKnownLayout = null; /* Map windowId -> { monitorSig, workspace } */
let _preUndockLayout = null; /* layout saved at undock, used to restore on dock */

/* Geometry signature of each monitor, e.g. "0,0,1920,1080". Monitors are
 * identified by geometry rather than connector name because that survives
 * dock/undock cycles reliably for a fixed desk setup. */
function _monitorSigs() {
    const sigs = [];
    const monitors = Main.layoutManager.monitors;
    for (let i = 0; i < monitors.length; i++) {
        const g = Main.layoutManager.get_monitor_geometry(i);
        sigs.push(`${g.x},${g.y},${g.width},${g.height}`);
    }
    return sigs;
}

function _snapshot(sigs) {
    const layout = new Map();
    const windows = global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null);
    for (const w of windows) {
        if (w.get_window_type() !== Meta.WindowType.NORMAL)
            continue;
        if (w.skip_taskbar)
            continue;
        const ws = w.get_workspace();
        layout.set(w.get_id(), {
            monitorSig: sigs[w.get_monitor()],
            workspace: ws ? ws.index() : 0,
        });
    }
    return layout;
}

/* Undock: move every window that was on a now-gone monitor onto the primary
 * monitor, spread evenly across the available workspaces. */
function _consolidate(sigs) {
    const sigSet = new Set(sigs);
    const primary = Main.layoutManager.primaryIndex;
    const wm = global.workspace_manager;
    const nWs = wm.n_workspaces;

    const displaced = [];
    const windows = global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null);
    for (const w of windows) {
        if (w.get_window_type() !== Meta.WindowType.NORMAL)
            continue;
        if (w.skip_taskbar)
            continue;
        const saved = _lastKnownLayout.get(w.get_id());
        /* Only windows we know were on a monitor that no longer exists.
         * Windows opened moments before the undock may not be in the
         * snapshot yet; those are left where Mutter put them. */
        if (!saved || sigSet.has(saved.monitorSig))
            continue;
        displaced.push(w);
    }

    displaced.sort((a, b) => a.get_id() - b.get_id());
    displaced.forEach((w, i) => {
        w.move_to_monitor(primary);
        const wsIdx = Math.floor(i * nWs / displaced.length);
        const ws = wm.get_workspace_by_index(wsIdx);
        const cur = w.get_workspace();
        if (ws && cur && cur.index() !== wsIdx)
            w.change_workspace(ws);
    });
}

/* Dock: put windows back on the monitor and workspace they occupied before
 * the undock. */
function _restore() {
    if (!_preUndockLayout)
        return;
    const sigs = _monitorSigs();
    const sigToIdx = new Map();
    sigs.forEach((s, i) => sigToIdx.set(s, i));
    const wm = global.workspace_manager;
    const nWs = wm.n_workspaces;

    const windows = global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null);
    for (const w of windows) {
        if (w.get_window_type() !== Meta.WindowType.NORMAL)
            continue;
        if (w.skip_taskbar)
            continue;
        const saved = _preUndockLayout.get(w.get_id());
        if (!saved)
            continue;
        const targetIdx = sigToIdx.get(saved.monitorSig);
        if (targetIdx === undefined)
            continue; /* that monitor is still not present */
        if (w.get_monitor() !== targetIdx)
            w.move_to_monitor(targetIdx);
        const wsIdx = Math.min(saved.workspace, nWs - 1);
        const cur = w.get_workspace();
        if (cur && cur.index() !== wsIdx)
            w.change_workspace(wm.get_workspace_by_index(wsIdx));
    }
}

function _onMonitorsChanged() {
    const sigs = _monitorSigs();
    const prev = _lastSigs;
    _lastSigs = sigs;
    /* Only act on changes in the number of monitors; resolution or
     * reordering changes are left alone. */
    if (!prev || prev.length === sigs.length)
        return;

    if (sigs.length < prev.length) {
        _preUndockLayout = _lastKnownLayout;
        _consolidate(sigs);
    } else {
        _restore();
    }
    _lastKnownLayout = _snapshot(sigs);
}

function _startSnapshotTimer() {
    _snapshotTimerId = GLib.timeout_add_seconds(
        GLib.PRIORITY_DEFAULT_IDLE, SNAPSHOT_INTERVAL_S, () => {
            _lastKnownLayout = _snapshot(_monitorSigs());
            return GLib.SOURCE_CONTINUE;
        });
}

function init() {
}

function enable() {
    _lastSigs = _monitorSigs();
    _lastKnownLayout = _snapshot(_lastSigs);
    _monitorsChangedId = global.display.connect(
        'monitors-changed', _onMonitorsChanged);
    _startSnapshotTimer();
}

function disable() {
    if (_monitorsChangedId !== null) {
        global.display.disconnect(_monitorsChangedId);
        _monitorsChangedId = null;
    }
    if (_snapshotTimerId !== null) {
        GLib.source_remove(_snapshotTimerId);
        _snapshotTimerId = null;
    }
    _lastKnownLayout = null;
    _preUndockLayout = null;
    _lastSigs = null;
}