# Noir Press

Turn selected Obsidian notes into noir newspapers. Write on textured paper in Live Preview, then switch to Reading view for a full newspaper layout. Your Markdown stays intact.

![A note in Live Preview with a selected phrase, a typewritten quote and a torn paper edge between two articles](https://raw.githubusercontent.com/strannii-ya/noir-press/1.6.1/docs/live-preview.jpg)

*Live Preview with a fictional case file. The paper, fonts and other effects are part of the plugin. All the words come from the note.*

## Make your first newspaper

Open a Markdown note and choose **Show as newspaper** from its file menu. You can also use the newspaper icon on the note or run **Noir Press: Toggle newspaper for this note** from the command palette. Use the same control to go back to the standard layout.

Only the notes you choose get this treatment. Other notes keep their usual appearance. No special syntax, frontmatter or templates are required.

## Write and read

- **Live Preview** keeps a single column for typing, selecting text, folding sections and checking tasks. The file name stays off the sheet. Use the tab or file explorer to rename the note.
- **Reading view** adds newspaper columns on wide screens, printed photographs and occasional handwritten or pencil marks. A narrow pane keeps one column. Hold your phone upright and the paper reaches both edges of the screen, with the same side margins for text as in Obsidian’s regular Reading view.
- **Source mode** keeps the standard Markdown editor. Choose Live Preview to write on paper.

Noir Press follows your current view. It never switches modes for you.

![Two clippings in Reading view with a photograph, a circled time and a handwritten question](https://raw.githubusercontent.com/strannii-ya/noir-press/1.6.1/docs/reading.jpg)

## Lay out an article

Use ordinary Markdown headings. Each heading sets the typeface and spacing for the text and lists beneath it. Nested headings start their own sections. Typing in a paragraph or folding a section preserves those choices. Renaming or moving headings can change the typography.

A horizontal rule starts a new clipping. Leave a blank line on either side so Obsidian recognizes the rule.

```markdown
# The last ferry

## At the ticket office

- Seven passengers
- Six return tickets

> The night watchman heard three whistles.

---

## On the back of the ticket

I checked the signature twice. Both times it was mine.
```

In Reading view, short articles can flow through two columns in panes at least 760 pixels wide. Noir Press checks the layout once per window and keeps a single column if headings or columns render incorrectly. In longer notes, individual long paragraphs can split into columns so Obsidian can load more text as you scroll. Tables and code blocks stay in one piece.

![A case file with numbered lists, bullets and tasks in different typefaces under each heading](https://raw.githubusercontent.com/strannii-ya/noir-press/1.6.1/docs/lists.jpg)

Try [The Third Blast](./docs/third-blast.md) with its [illustration](./docs/north-quay.png) in the same folder, or open [The Last Ferry](./docs/last-ferry.md) for a list-only example.

Under **Settings → Noir Press**, choose Amber, Midnight or Monochrome paper, turn columns off or keep illustrations in color.

## Installation

Open [Noir Press in the community directory](https://community.obsidian.md/plugins/noir-press), choose **Add to Obsidian**, then install and enable it.

Requires Obsidian 1.15.1 or later. The same release targets desktop and mobile. The layout has been tested on desktop, including narrow panes. Physical iOS and Android devices have not been tested yet.

For manual installation, download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/strannii-ya/noir-press/releases/latest). Place all three in `.obsidian/plugins/noir-press/` inside your vault, restart Obsidian and enable **Noir Press** under **Community plugins**.

## Privacy

The plugin stores the paths of selected notes and display preferences in its own `data.json`. It follows renames and moves made in Obsidian. Switching the layout leaves your Markdown, properties and attachments untouched. All fonts and textures are bundled. The plugin makes no network requests and collects no analytics.

## Development

Run `npm run build` to assemble the JavaScript in `src/` into a readable `main.js`. This step works without dependencies, fonts, textures or a previous build. The checked-in `styles.css` is ready to use. To regenerate the stylesheet from local assets and run the test suite, use Node.js 24.

```sh
npm run build
npm run build:css
npm test
```

See the [contributing guide](./CONTRIBUTING.md) for a quick manual check.

## License

The code is available under the [MIT License](./LICENSE). Playfair Display, Oswald, PT Sans, Roboto Condensed and Caveat are distributed under the SIL Open Font License 1.1. Copyright notices and licenses are included in the stylesheet and the [fonts directory](./fonts/).
