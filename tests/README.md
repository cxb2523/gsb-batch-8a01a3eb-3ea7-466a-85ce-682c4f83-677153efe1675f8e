# Tests

Lifecycle / race tests for the floating player in `extension/content.js`.

The suite runs the real `content.js` inside Node's `vm` with a hand-written fake
browser (`tests/fakes.js`): fake DOM, fake `chrome.storage`, fake `WaveSurfer`
and fake `AudioContext`. No dependencies and no network access are required.

```bash
node --test            # Node 18+ (built-in test runner)
```

What is covered:

| Test | Guarantee |
| --- | --- |
| rapid switching keeps exactly one live session | each load retires the previous instance |
| late ready/error from an obsolete session cannot touch UI or play | stale decode callbacks are inert |
| stale error cannot show an error message for the new source | per-session error/loader ownership |
| delayed resize update from an old session is cancelled | deferred timers die with the session |
| switching sources releases the previous gain graph and AudioContext | disconnect + `close()` on switch |
| closing the player tears down every resource | disconnect + `close()` on close |
| re-clicking a loading or loaded source does not spawn extra sources | one `MediaElementSource` per element |
| gain, speed, volume and playback mode survive a source switch | settings reapplied to the new session |
| boost toggle keeps slider, media volume and gain consistent | unified slider↔volume↔gain mapping |
| boost toggle never produces out-of-range values | clamping on every conversion |
| failed session can be retried by clicking the same link again | retry creates a fresh session |
| no unhandled rejections when switching mid-load | superseded loads are swallowed |
| hotkeys and playback mode still target the live session only | input routing is session-scoped |
| volume, speed and boost settings persist across source switches | storage behavior unchanged |

`tests/player-harness.js` drives the player through real user interactions
(link clicks, close button, volume bar drag, speed menu, storage changes), so the
tests do not rely on any test-only hooks in production code.
