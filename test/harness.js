/*
 * Test harness for extension.js. Mocks the GNOME Shell environment
 * (imports.gi, imports.ui.main, global.display, global.workspace_manager)
 * and simulates dock/undock cycles. Run with: node test/harness.js
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let failures = 0;
function check(desc, actual, expected) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a === e) {
        console.log(`  ok: ${desc}`);
    } else {
        failures++;
        console.log(`  FAIL: ${desc}\n    expected: ${e}\n    actual:   ${a}`);
    }
}

/* ---------- mocks ---------- */

function makeMonitor(x, y, w, h) {
    return { x, y, width: w, height: h };
}

function makeWindow(id, monitorIdx, wsIdx) {
    return {
        _id: id,
        _monitor: monitorIdx,
        _ws: wsIdx,
        get_id() { return this._id; },
        get_window_type() { return 0; }, /* Meta.WindowType.NORMAL */
        skip_taskbar: false,
        get_monitor() { return this._monitor; },
        get_workspace() { return { index: () => this._ws }; },
        move_to_monitor(i) { this._monitor = i; },
        change_workspace(ws) { this._ws = ws.index(); },
    };
}

const laptop = makeMonitor(0, 0, 1920, 1080);
const extA = makeMonitor(1920, 0, 2560, 1440);
const extB = makeMonitor(4460, 0, 2560, 1440);

let monitors = [laptop, extA, extB];
let windows = [];
let nWorkspaces = 3;
let workspaces = [0, 1, 2].map(i => ({ index: () => i }));

let monitorsChangedHandler = null;
let timerCallback = null;

const imports = {
    gi: {
        Meta: {
            TabList: { NORMAL_ALL: 1 },
            WindowType: { NORMAL: 0 },
        },
        GLib: {
            PRIORITY_DEFAULT_IDLE: 0,
            SOURCE_CONTINUE: true,
            timeout_add_seconds(_prio, _secs, cb) { timerCallback = cb; return 42; },
            source_remove() {},
        },
    },
    ui: {
        main: {
            layoutManager: {
                get monitors() { return monitors; },
                primaryIndex: 0,
                get_monitor_geometry(i) { return monitors[i]; },
            },
        },
    },
};

const sandboxGlobal = {
    display: {
        get_tab_list() { return windows; },
        connect(_sig, cb) { monitorsChangedHandler = cb; return 7; },
        disconnect() {},
    },
    workspace_manager: {
        get n_workspaces() { return nWorkspaces; },
        get_workspace_by_index(i) { return workspaces[i] || null; },
    },
};

const context = vm.createContext({
    imports,
    global: sandboxGlobal,
    console,
    Map,
    Set,
    Math,
    JSON,
});

const extPath = path.join(__dirname, '..', 'extension.js');
vm.runInContext(fs.readFileSync(extPath, 'utf8'), context, { filename: 'extension.js' });

function fireMonitorsChanged() { monitorsChangedHandler(); }
function fireSnapshot() { timerCallback(); }
function state() {
    return windows.map(w => ({ id: w._id, mon: w._monitor, ws: w._ws }));
}

/* ---------- tests ---------- */

console.log('scenario: 3 monitors -> undock -> dock');

monitors = [laptop, extA, extB];
windows = [
    makeWindow(1, 0, 0), /* laptop, stays */
    makeWindow(2, 1, 1), /* external A */
    makeWindow(3, 2, 0), /* external B */
    makeWindow(4, 0, 1), /* laptop, stays */
];
context.enable();

/* snapshot timer fires periodically; simulate one before the undock */
fireSnapshot();

/* undock: both external monitors gone */
monitors = [laptop];
fireMonitorsChanged();

check('w1 untouched on laptop ws0', state()[0], { id: 1, mon: 0, ws: 0 });
check('w4 untouched on laptop ws1', state()[3], { id: 4, mon: 0, ws: 1 });
/* 2 displaced windows over 3 workspaces -> ws0 and ws1 (even spread) */
check('w2 moved to laptop', state()[1].mon, 0);
check('w3 moved to laptop', state()[2].mon, 0);
check('w2 spread to ws0', state()[1].ws, 0);
check('w3 spread to ws1', state()[2].ws, 1);

/* dock: externals come back */
monitors = [laptop, extA, extB];
fireMonitorsChanged();

check('w2 restored to extA ws1', state()[1], { id: 2, mon: 1, ws: 1 });
check('w3 restored to extB ws0', state()[2], { id: 3, mon: 2, ws: 0 });
check('w1 still laptop ws0', state()[0], { id: 1, mon: 0, ws: 0 });

console.log('scenario: second undock/dock cycle');
fireSnapshot();
monitors = [laptop];
fireMonitorsChanged();
check('w2 consolidated again', state()[1].mon, 0);
check('w3 consolidated again', state()[2].mon, 0);
monitors = [laptop, extA, extB];
fireMonitorsChanged();
check('w2 restored again', state()[1], { id: 2, mon: 1, ws: 1 });
check('w3 restored again', state()[2], { id: 3, mon: 2, ws: 0 });

console.log('scenario: ignored events');
const mid = makeMonitor(1920, 0, 1920, 1080);
monitors = [laptop, mid, extB]; /* same count, new geometry */
fireMonitorsChanged();
check('same-count change ignored (w2 stays)', state()[1].mon, 1);

console.log('scenario: workspace count clamping on dock');
/* keep the same monitor set (mid, not extA) so signatures stay consistent */
fireSnapshot(); /* snapshot while still docked, like the real timer */
monitors = [laptop];
fireMonitorsChanged(); /* undock again */
nWorkspaces = 1;
workspaces = [{ index: () => 0 }];
monitors = [laptop, mid, extB];
fireMonitorsChanged();
check('w2 clamped to ws0', state()[1], { id: 2, mon: 1, ws: 0 });
check('w3 clamped to ws0', state()[2], { id: 3, mon: 2, ws: 0 });

console.log('scenario: window closed while undocked is not resurrected');
nWorkspaces = 3;
workspaces = [0, 1, 2].map(i => ({ index: () => i }));
windows = windows.filter(w => w._id !== 3);
/* put w2 back on the external monitor as it was when docked */
windows.find(w => w._id === 2)._monitor = 1;
windows.find(w => w._id === 2)._ws = 1;
fireSnapshot(); /* snapshot while still docked */
monitors = [laptop];
fireMonitorsChanged(); /* undock */
monitors = [laptop, mid, extB];
fireMonitorsChanged(); /* dock; w3 gone, w2 restored */
/* w4 sits on ws0 because the previous scenario clamped it there */
check('w2 restored, w3 not resurrected', state(), [
    { id: 1, mon: 0, ws: 0 },
    { id: 2, mon: 1, ws: 1 },
    { id: 4, mon: 0, ws: 0 },
]);

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);