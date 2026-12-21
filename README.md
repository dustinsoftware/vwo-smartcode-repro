# VWO SmartCode ASYNC node restoration

Removing the replacement node in the same turn leaves a white overlay that
blocks clicks in 2.2 or an invisible but clickable button in 3.0. Waiting
one animation frame before removal leaves the button visible and clickable
in both versions.

The repro runs the actual inline SDK with dummy account ID `123456` and
simulates the tag timing. It makes no live requests.

For a fresh setup, use Node.js 22+ and an internet connection to install
project dependencies and Playwright's Chromium headless shell:

```sh
npm ci --legacy-peer-deps --ignore-scripts --registry=https://registry.npmjs.org
npx playwright install chromium --only-shell
```

[CI](https://github.com/dustinsoftware/vwo-smartcode-repro/actions/workflows/repro.yml)
checks that `npm test` reports 2.2 then 3.0 and that each `--version` command
reports only the requested version. It also runs `--fast` and `--long` with
both versions. `PASS` means the same-turn case reproduced
the bug and the one-frame control left the button visible and clickable.
After setup, you can run the same tests offline without a Next server:

```sh
npm test
npm test -- --version 2.2
npm test -- --version 3
npm test -- --fast
npm test -- --long
```

`npm test` and `node repro.mjs` run 2.2 then 3.0 by default, including with
`--fast` or `--long`. To run just one version, use `--version 2.2`,
`--version 3` or `--version 3.0`. The last two are equivalent.

Put `--fast` or `--long` before or after the version option. By default each
case runs immediately and is checked again after 2600 ms. `--fast` runs 100
pairs per version without rechecking. `--long` rechecks one pair per version
after 32 seconds.
Invalid arguments and unexpected results exit nonzero.

Both versions explicitly use `type: 'ASYNC'`. The harness runs the unmodified
inline script emitted by `vwo-smartcode-nextjs@1.4.6`, without the preconnect
link. Version 3.0 defaults to SYNC, which is not tested. For live use, 3.0
must be enabled and shown in your VWO dashboard.

Playwright serves the page locally in offline Chromium and holds one request
pending: `/j.php` for 2.2 or `/tag/123456.js` for 3.0. Other requests are
aborted and fail the test. The harness immediately cancels the SDK's 2500 ms
settings timer, then simulates a tag replacing the SDK node with an empty
STYLE using the same ID, `_vis_opt_path_hides`.

Removing the replacement in the same turn lets the SDK restore its original
node. In the control, the SDK sees the replacement for one animation frame
before removal and restores that exact replacement instead.

| Case | Restored node | Body opacity | Hit at button center | Mouse click received by |
| --- | --- | --- | --- | --- |
| 2.2 same turn | Original white DIV | 1 | DIV | DIV |
| 3.0 same turn | Original STYLE | 0 | Button | Button |
| Either control | Empty replacement STYLE | 1 | Button | Button |

The harness checks the runtime SDK version, object identity, visibility,
computed body opacity, `elementFromPoint` and Playwright mouse click counts.
In the 3.0 race the button is invisible but still receives clicks at its
center. These results describe the simulated timing, not live tag behavior
or how often the race occurs.
