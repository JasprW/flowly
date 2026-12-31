# Local file links — 2026-12-31

Tree: `6384b48` plus the uncommitted link-rendering change. Paseo 0.23.1, web client, 1700 × 1000.

## Parser and destination (before → after)

| Input | Before | After |
| --- | --- | --- |
| relative path, `:12`, `#L12-L20`, absolute, `~/`, `file://`, `<path with spaces>`, `(group)/[id]` | resolved | same |
| `**[a](/x/__init__.py)**`, `*[a](docs/a_b.md)*`, `[[Feature] a](docs/a.md)` | no link | resolved |
| a path with spaces without `<>`, a bare or backticked path | no link | no link |

## Click in the web client

A temporary card in Tinylink with five file links in its description (the card panel renders them with the same component as agent replies). Each link opened a Paseo file tab with no page error:

| Link | Opened |
| --- | --- |
| `[plain file](src/code.js)` | `code.js` PASS |
| `**[bold file](src/store.js)**` | `store.js` PASS |
| `` **[`limiter.js:3`](src/limiter.js#L3)** `` | `limiter.js`, cursor on line 3 PASS |
| `*[italic file](src/server.js:2)*` | `server.js` PASS |
| `**[absolute file](/…/tinylink/package.json)**，…` | `package.json` PASS |

The card and its workspace were deleted afterwards; neither is on the board or in Paseo.

## Click in a session transcript

`node verify-session.mjs` ([script](verify-session.mjs)), ALL PASSED. A Claude Haiku session in a temporary Tinylink card replied with these links; each was clicked in the card sidebar:

| Link | Result |
| --- | --- |
| `` **[`limiter.js:9`](src/limiter.js#L9)** `` | `limiter.js`, cursor on line 9 PASS |
| `[server ref](src/server.js:4)` | `server.js`, cursor on line 4 PASS |
| `**see https://example.com/search?q=foo*bar now**` | opened the whole URL (request answered locally) PASS |
| `*see https://example.com/wiki/foo*中文 now*` | opened the whole URL (request answered locally) PASS |
| `**https://example.com/guide**的说明，另见 https://example.com/src/**/index` | both URLs opened whole, without the `**` around the first PASS |
| `**https://example.com/docs**的说明，另见 https://example.com/中文?q=a**b&x=**index` | both URLs opened whole PASS |
| `(see https://example.com/wiki/Foo_(bar))` | opened the URL with its `(bar)` and without the outer `)` (tree `19c4929` plus the uncommitted parentheses change) PASS |
| `(see https://example.com/wiki/Foo_(bar_(baz)))` | opened the URL with both pairs, without the outer `)` PASS |

The card, its workspace and the session were deleted afterwards.

The first run reported both file links as FAIL although the screenshot showed them open: the script looked for `Ln 9, Col 1` as one text line. The check was corrected and the whole run repeated. It was repeated again, with the added URL lines, after the last parser change.

Not run: compact width, desktop app window, phone.

Screenshots: [card panel](card-description.png), [opened file](opened-limiter-js.png), [session transcript](session-transcript.png), [opened from the transcript](session-opened-limiter-js.png).
