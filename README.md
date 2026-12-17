# Dock Layout

A GNOME Shell extension that fixes the "I unplugged my dock and now my
windows are scattered" problem.

## The problem

You work across three monitors and several workspaces. When you disconnect
your dock, Mutter force-migrates every window onto your laptop screen,
piled on top of each other. You end up manually dragging windows back into
a sane arrangement — and then doing the reverse when you plug back in.

## What it does

- **Undock (monitors disconnect):** every window that was on a monitor that
  no longer exists is moved onto the laptop screen and spread evenly across
  your workspaces. Windows that were already on the laptop screen are left
  alone.
- **Dock (monitors reconnect):** each window jumps back to the exact monitor
  and workspace it occupied before you undocked.
- Resolution changes and monitor reordering (same monitor count) are
  ignored — only plug/unplug events trigger a rearrangement.

No configuration, no UI. It just works in the background.

## How it works

The extension keeps a lightweight snapshot (every 2 seconds) of which window
is on which monitor and workspace. When `monitors-changed` fires:

1. If the monitor count **dropped**, the pre-change snapshot is remembered
   and displaced windows are consolidated onto the primary monitor, spread
   across workspaces.
2. If the monitor count **grew**, windows are restored from the remembered
   snapshot to their original monitor and workspace.

Monitors are identified by geometry (position + size), which survives
dock/undock cycles reliably for a fixed desk setup.

## Installation

### From source

```bash
git clone https://github.com/hananf11/gnome-dock-layout
mkdir -p ~/.local/share/gnome-shell/extensions/dock-layout@hananf11.github.io
cp gnome-dock-layout/extension.js gnome-dock-layout/metadata.json \
   ~/.local/share/gnome-shell/extensions/dock-layout@hananf11.github.io/
gnome-extensions enable dock-layout@hananf11.github.io
```

Log out and back in once if the extension does not appear immediately.

### From extensions.gnome.org

*(not published yet)*

## Limitations

- Windows opened in the ~2 seconds before an undock may not be in the
  snapshot yet and will stay where Mutter puts them.
- If you change your monitor arrangement (different geometry) between
  undocking and docking, windows whose saved monitor no longer matches any
  current monitor are left where they are.
- State is per-session; closing the lid and reopening the dock restores
  windows as long as the session stayed alive.

## Testing

The rearrangement logic is covered by a mock-based harness that simulates
dock/undock cycles without a real GNOME session:

```bash
node test/harness.js
```

## License

MIT — see [LICENSE](LICENSE).