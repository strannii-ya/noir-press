# Contributing to Noir Press

To report a problem, include your Obsidian version, platform, theme and view mode. A small Markdown sample with invented content helps reproduce layout bugs. Please keep private notes, vault paths and plugin settings out of issues and screenshots.

## Build and test

Use Node.js 24. The repository has no third-party build dependencies. Run these commands from its root.

```sh
npm run build
npm run build:css
npm test
```

The first command joins the JavaScript sources, checks the syntax and writes `main.js`. The second regenerates `styles.css` from bundled artwork, fonts and stylesheets. Include the rebuilt files when changing the corresponding sources.

## Try a change in Obsidian

1. Copy `main.js`, `manifest.json` and `styles.css` into `.obsidian/plugins/noir-press/` in a test vault, then enable the plugin.
2. Copy the two Markdown samples and `north-quay.png` from `docs/` into the same folder in that vault.
3. Enable the newspaper layout on one note. Check that the other keeps its original appearance.
4. In Live Preview, type a line under a heading, undo it and fold the section. Check that the next section keeps its typeface.
5. In Reading view, resize the pane, then turn the newspaper layout off. Confirm the original Markdown, images, tasks and links are intact.
6. On a portrait phone, compare the sides of a paragraph with the newspaper layout on and off. The text should line up, the paper and torn edges should span the pane, and folding controls should remain reachable. Rotate to landscape and check that the outer margins return.

Describe the behavior you changed and which checks you ran in your pull request.
