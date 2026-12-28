# Local file links verification

2026-12-18. Paseo 0.21.6 and its bundled web client in a headless Chromium context. The daemon, browser context, project and workspace were isolated. The run used the repository dependency lock and disabled Flowly telemetry.

| Check | Result |
| --- | --- |
| `npm run typecheck` | Exit 0 |
| `NODE_ENV=test FLOWLY_TELEMETRY=0 npm test` | Exit 0. 1,676 passed, 6 skipped after the review fixes. The file-link cases cover path decoding and copying, named fragments, extensionless filenames, line and range hints, workspace and host selection, and missing or rejected SDK access. |
| Isolated Paseo install and browser run `120d0454-dd0c-480c-aae5-bc7f2996f780` | Exit 0. At 1440 × 900 and 480 × 820 a card link opened the native file panel and displayed the contents of a workspace-relative file with a space in its name. A relative link from a Markdown artifact opened the file beside that artifact. A missing file displayed Paseo's error. The HTTPS link opened a browser tab. A route intercepted that request within the fixture browser. |
| Session browser run `9b93aad5-ceed-4247-aaaa-548d6c5ab195` | Exit 0. The link in a reply from the fixture Haiku 5.5 session `d275294f-306d-4d82-a75b-ffcb1878ef74` opened the workspace file in Paseo's file panel. |
| Cleanup | The browser contexts closed, the fixture session was removed from Paseo, both fixture projects were removed from Flowly and Paseo, and the test daemons and temporary files were removed. |

Earlier browser attempts hit selectors that missed the sidebar button or an onboarding overlay. The successful runs used the sidebar button and dismissed the overlay through the UI. The browser runs exercised the initial implementation. Tests cover the subsequent parser fixes and verify the line and range passed to Paseo. Direct visual verification of the line selection, the clipboard on an older installed app, native desktop windows and physical phones remains unrun.
