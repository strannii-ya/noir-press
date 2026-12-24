"use strict";

// BEGIN SECTION PLAN
function inkHash(key) {
    let x = 2166136261;
    for (let i=0; i<key.length; i++) x = Math.imul(x ^ key.charCodeAt(i), 16777619);
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    return (x ^ (x >>> 16)) >>> 0;
}

// Make a stable draw for each physical clipping. Check the preceding draw
// directly so virtualization and folding cannot change the spacing of marks.
function paperWear(seed, index) {
    const sample = n => inkHash(seed + "/" + n);
    const draw = sample(index), prev = sample(index - 1);
    const cup = (draw & 255) < 54 && (prev & 255) >= 54;
    const tear = ((draw >>> 8) & 255) < 70 && ((prev >>> 8) & 255) >= 70;
    const left = !!(draw & (1 << 16));
    const tornLeft = cup ? !left : !!(draw & (1 << 17));
    const details = ["crease","rust","blot","ghost","curl","pin"];
    const detail = draw >>> 24;
    const patina = !cup && !tear && detail < 78 && detail % 6 !== (prev >>> 24) % 6
        ? details[detail % 6] : null;
    return {
        cup: cup ? (left ? "l" : "r") + (1 + ((draw >>> 18) & 1)) : null,
        tear: tear ? (tornLeft ? "l" : "r") + (1 + ((draw >>> 19) & 1)) : null,
        patina,
        flip: patina && left ? "yes" : null,
        // Alternate two lighter and two darker stocks across the cut.
        stock: ((index + inkHash(seed + "/stock")) & 1) * 2 + ((draw >>> 20) & 1),
        tilt: index && ((draw >>> 21) & 3) === 0 ? (left ? "l" : "r") : null
    };
}

function accentChoice(seed, kind, text) {
    const bold = kind === "strong";
    if (!text || text.length > (bold ? 18 : 68) || /[\r\n]/.test(text) || !text.trim()) return null;
    const roll = inkHash(seed + "/" + kind + "/" + text) % 100;
    return bold ? (roll < 16 ? "circle" : null) : (roll < 28 ? "hand" : null);
}

// Use Obsidian's parsed block types. Frontmatter, Setext underlines,
// fenced code, quotes and embedded Markdown cannot create a cut by accident.
function articleStarts(headings, sections) {
    if (!sections?.some(s => s.type === "thematicBreak")) return headings;
    const starts = [];
    const afterBreak = new Set();
    for (let i = 0; i < sections.length; i++) {
        const { type, position } = sections[i];
        if (type !== "thematicBreak") continue;
        const next = sections[i + 1];
        if (next?.type === "thematicBreak") continue;
        // A heading directly after the cut already starts the next article.
        // Do not count it twice or choose a separate style for an empty block.
        if (next?.type === "heading") afterBreak.add(next.position.start.line);
        else starts.push({cut:true, position, level:7, heading:""});
    }
    for (const h of headings) {
        starts.push(afterBreak.has(h.position.start.line) ? {...h, afterBreak:true} : h);
    }
    return starts.sort((a,b) => a.position.start.line - b.position.start.line);
}

// Deterministic choices per heading path. The section's text, screen position,
// file name and fold state are deliberately absent from the random seed.
function sectionPlan(headings) {
    const stack = [];
    const repeats = new Map();
    const siblings = new Map();
    let previous, penultimate;
    return headings.map(({ heading, level, position, cut, afterBreak }) => {
        // Unheaded introductory text uses the default typography.
        if (!previous && (cut || afterBreak)) previous = { type:0, density:0, layout:0, body:0, print:0 };
        while (stack.length && stack.at(-1).level >= level) stack.pop();
        const parent = stack.at(-1)?.key || "";
        const base = parent + "\u001f" + level + ":" + heading.trim();
        const occurrence = repeats.get(base) || 0;
        repeats.set(base, occurrence + 1);
        const key = base + "\u001e" + occurrence;
        // A paper cut affects the layout, never the heading/folding tree.
        if (!cut) stack.push({level, key});

        let value = 2166136261;
        for (let i = 0; i < key.length; i++) value = Math.imul(value ^ key.charCodeAt(i), 16777619);
        const pick = (avoid, pool = [0, 1, 2]) => {
            value ^= value << 13;
            value ^= value >>> 17;
            value ^= value << 5;
            const options = pool.filter(n => !avoid.includes(n));
            return options[(value >>> 0) % options.length];
        };
        const peer = siblings.get(parent);
        const avoid = axis => {
            const recent = [previous?.[axis], peer?.last[axis]];
            const prior = peer?.before?.[axis];
            // Show the range of faces in the opening three articles, then
            // let each heading choose freely without cycling through 0,1,2.
            if (peer?.count === 2 && recent[0] === recent[1]) recent.push(prior);
            return recent;
        };
        const item = {
            line:position.start.line,
            type:pick(avoid("type")),
            density:pick([previous?.density]),
            layout:pick(avoid("layout"))
        };
        // Draw body text separately and last so existing headlines, sizes and
        // layouts stay intact. Mix serif and sans in every three sections.
        const serif = [0, 1, 2], sans = [3, 4];
        let pool = [...serif, ...sans];
        if (penultimate && (penultimate.body >= 3) === (previous.body >= 3)) {
            pool = previous.body >= 3 ? serif : sans;
        } else if (!penultimate && previous && (cut || afterBreak) && previous.body < 3) {
            pool = sans;
        }
        const recent = [previous?.body, penultimate?.body, peer?.last.body];
        item.body = pick(pool.some(n => !recent.includes(n)) ? recent : [previous?.body], pool);
        // A shared set of finer details for the prose and materials under
        // this heading. Draw last to preserve the existing type and layout.
        item.print = pick(avoid("print"));
        siblings.set(parent, { last:item, before:peer?.last, count:(peer?.count ?? 0) + 1 });
        penultimate = previous;
        previous = item;
        return item;
    });
}
// END SECTION PLAN

function setMark(el, key, value) {
    if (value == null) {
        if (el.dataset[key] !== undefined) delete el.dataset[key];
    } else if (el.dataset[key] !== String(value)) el.dataset[key] = String(value);
}

function decoratePaper(block, wear) {
    setMark(block,"npCup",wear?.cup);
    setMark(block,"npTear",wear?.tear);
    setMark(block,"npPatina",wear?.patina);
    setMark(block,"npFlip",wear?.flip);
    setMark(block,"npStock",wear?.stock);
    if (!wear?.cup && !wear?.tear && !wear?.patina) block.style?.removeProperty("--np-room");
}

// Keep the graphics on their own sheet, including when a heading is folded.
// The measured space constrains absolute decoration only, never the text flow.
function sizePaper(page) {
    const bounds = Array.from(page.querySelectorAll(":scope > :is(.mod-header,.el-hr,.mod-footer):not([hidden])"));
    const lengths = [];
    const sheet = page.getBoundingClientRect();
    const colors = [];
    // The paint layer follows the native columns, with each change in tint
    // hidden in the centre of a torn gap. No extra page wrappers are needed.
    let stock = page.dataset.npFirst ?? "0";
    for (const [i, block] of bounds.entries()) {
        const {npCup,npTear,npPatina,npStock} = block.dataset;
        const box = block.getBoundingClientRect();
        if (npStock && block.classList.contains("el-hr")) {
            const cut = Math.round(box.top + box.height/2 - sheet.top) + "px";
            colors.push("var(--np-stock-"+stock+") "+cut,"var(--np-stock-"+npStock+") "+cut);
        }
        if (npStock) stock = npStock;
        if (!npCup && !npTear && !npPatina) continue;
        const room = (bounds[i+1]?.getBoundingClientRect().top ?? sheet.bottom) - box.bottom;
        lengths.push([block, (room < 62 ? 0 : Math.floor(room))+"px"]);
    }
    if (!colors.length) colors.push("var(--np-stock-"+stock+")","var(--np-stock-"+stock+")");
    const wash = "linear-gradient(to bottom, "+colors.join(", ")+")";
    if (page.style.getPropertyValue("--np-wash") !== wash) page.style.setProperty("--np-wash",wash);
    for (const [block, room] of lengths) {
        if (block.style.getPropertyValue("--np-room") !== room) block.style.setProperty("--np-room",room);
    }
}

// Find the innermost heading at a source line even when earlier blocks
// are folded or are outside the virtualized portion of the reading pane.
function sectionAt(plan, line) {
    let lo = 0, hi = plan.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (plan[mid].line <= line) lo = mid + 1;
        else hi = mid;
    }
    return lo - 1;
}

function headingOf(block) {
    const tag = block.firstElementChild?.tagName;
    if (!/^H[1-6]$/.test(tag) || !block.classList.contains("el-" + tag.toLowerCase())) return null;
    const h = block.firstElementChild;
    return { level:Number(tag[1]), heading:h.dataset.heading ?? h.textContent.trim() };
}

// Anchor a single drop cap to the first prose paragraph in the source.
// Neither a collapsed section nor the virtual scroller may move it.
function leadParagraph(sections, source) {
    for (const {type, position} of sections ?? []) {
        if (type !== "paragraph") continue;
        const {start, end} = position;
        const text = source.slice(start.offset, end.offset).trim();
        if (!/^\p{L}/u.test(text)) continue;
        if (text.length < 65 || text.length > 520 || start.line !== end.line) return null;
        return {line:start.line, text};
    }
    return null;
}

function decorateBlock(block, variant) {
    if (!variant) {
        delete block.dataset.npType;
        delete block.dataset.npBody;
        delete block.dataset.npDensity;
        delete block.dataset.npLayout;
        delete block.dataset.npPrint;
        return;
    }
    for (const [key, number] of [["npType",variant.type],["npBody",variant.body],["npDensity",variant.density],["npLayout",variant.layout],["npPrint",variant.print]]) {
        const value = String(number);
        if (block.dataset[key] !== value) block.dataset[key] = value;
    }
}

// Never move an image out of its native paragraph. Obsidian owns its media
// viewer, width hint, lazy loading, links and virtualized block lifecycle.
function imagesOnly(p) {
    const pictures = [];
    for (const node of p.childNodes ?? []) {
        if (node.nodeType === 3 && !node.textContent.trim() || node.tagName === "BR") continue;
        if (node.tagName !== "IMG" && !node.classList?.contains("image-embed")) return [];
        pictures.push(node);
    }
    return pictures;
}

function decorateParagraphs(page, seed, wide) {
    const rows = new Map();
    for (const p of page.querySelectorAll(":scope > .el-p > p")) {
        const {npPrint,npBody,npLayout} = p.parentElement.dataset;
        const ink = npPrint == null ? seed : seed+"/"+npPrint+npBody+npLayout;
        const only = p.childNodes?.length === 1 ? p.firstElementChild : null;
        const italic = only?.tagName === "EM";
        const images = imagesOnly(p);
        const single = images.length === 1 ? images[0] :
            only?.classList.contains("image-embed") ? only : null;
        p.classList.toggle("np-italic",italic);
        p.classList.toggle("np-figure",!!single);
        const prose = !italic && !single && !images.length;
        const simple = prose && !p.querySelector("img,.internal-embed,code,br");
        p.classList.toggle("np-wide-text",wide && simple && p.textContent.length >= 330);
        p.classList.toggle("np-drop-cap",simple && p.parentElement.classList.contains("np-lead"));
        p.parentElement.classList.toggle("np-italic-row",italic);
        p.parentElement.classList.toggle("np-photo-row",!!single);
        p.parentElement.classList.toggle("np-prose",prose);
        p.parentElement.classList.toggle("np-illustrated",!!images.length || !!p.querySelector(".image-embed"));
        // The small change in density is confined to short text-only runs.
        const plain = !p.firstElementChild && p.textContent.length >= 45 && p.textContent.length < 330;
        p.classList.toggle("np-faded",plain && inkHash(ink+"/fade/"+p.textContent)%100 < 8);
        let circled = false, written = false;
        for (const el of p.querySelectorAll(":scope > strong, :scope > em")) {
            const bold = el.tagName === "STRONG";
            const skip = italic || el.firstElementChild || (bold ? circled : written);
            const accent = skip ? null : accentChoice(ink,bold ? "strong" : "em",el.textContent);
            setMark(el,"npAccent",accent);
            if (accent === "circle") circled = true;
            if (accent === "hand") written = true;
        }
        rows.set(p.parentElement,{p,single,count:images.length});
    }
    for (const [block,{p,single,count}] of rows) {
        const prev = single && rows.get(block.previousElementSibling)?.single;
        const next = single && rows.get(block.nextElementSibling)?.single;
        const film = count > 1 ? "row" : prev ? (next ? "middle" : "end") : next ? "start" : null;
        setMark(p,"npFilm",film);
        block.classList.toggle("np-film-row",!!film);
        let mount = null;
        if (single && !film) {
            const key = single.getAttribute?.("src") || single.getAttribute?.("alt") || "";
            const choice = block.dataset.npPrint ?? inkHash(seed + "/photo/" + key);
            mount = ["tape","corners","clip"][(Number(choice) + inkHash(seed+"/mount")) % 3];
        }
        setMark(p,"npMount",mount);
    }
}

// Inspect only native blocks already being painted. A change to a nested
// widget should never force selector invalidation across the whole vault.
function markMaterial(block) {
    const classes = block.classList;
    const list = classes.contains("el-ol") || classes.contains("el-ul");
    classes.toggle("np-short-list",list && !block.querySelector("li:nth-child(6)"));
    classes.toggle("np-plain-list",classes.contains("el-ol") && !block.querySelector(":scope > ol > .task-list-item"));
    classes.toggle("np-quote",classes.contains("el-blockquote") && !block.querySelector(":scope > blockquote > .callout"));
    classes.toggle("np-table",(classes.contains("el-table") || classes.contains("el-div")) && !!block.querySelector(":scope > table"));
}

// Some WebViews accept multicolumn declarations but do not lay out a
// full-width headline followed by two balanced columns. Test real geometry
// once per window in isolation. If the test fails, keep the single flow.
const columnLayouts = new WeakMap();
function columnSheet(doc) {
    const win = doc.defaultView;
    if (!doc.body || !win.CSSStyleSheet?.prototype.replaceSync || !doc.adoptedStyleSheets ||
        !win.CSS?.supports?.("(container-type:inline-size) and (width:1cqi) and (column-span:all) and (break-inside:avoid-column) and (break-after:avoid)")) return null;
    const host = doc.createElement("div");
    try {
        const shadow = host.attachShadow({mode:"closed"});
        const sheet = new win.CSSStyleSheet();
        sheet.replaceSync(`
            :host { position:fixed; top:0; left:0; visibility:hidden; pointer-events:none; }
            section { width:100px; column-count:2; column-gap:4px; column-rule:1px solid; }
            div { height:4px; break-inside:avoid-column; }
            div:first-child { column-span:all; }
        `);
        shadow.adoptedStyleSheets = [sheet];
        const page = shadow.appendChild(doc.createElement("section"));
        const [title, left, right] = Array.from({length:3}, () => page.appendChild(doc.createElement("div")));
        doc.body.appendChild(host);
        if (title.offsetWidth !== 100 || left.offsetWidth !== 48 || right.offsetWidth !== 48 ||
            left.offsetTop !== right.offsetTop || left.offsetTop <= title.offsetTop ||
            Math.abs(left.offsetLeft - right.offsetLeft) !== 52) return null;
        shadow.adoptedStyleSheets = [];
        sheet.replaceSync(`
            @container press (min-width: 760px) {
              .np-reader.np-columns.np-brief:not(.np-short) > .markdown-preview-view > .markdown-preview-sizer.np-complete,
              .np-reader.np-columns:not(.np-brief) > .markdown-preview-view > .markdown-preview-sizer > .el-p > p.np-wide-text {
                column-count:2;
                column-gap:var(--np-gap);
                column-rule:1px solid var(--np-shade);
              }
              .np-reader.np-columns.np-brief > .markdown-preview-view > .markdown-preview-sizer::before,
              .np-reader.np-columns.np-brief > .markdown-preview-view > .markdown-preview-sizer > :is(
                .markdown-preview-pusher,.mod-header,.mod-footer,.el-h1,.el-hr,.el-pre,.el-table,.el-div,.el-h1 + .el-p.np-italic-row
              ) {column-span:all}
              .np-reader.np-columns.np-brief > .markdown-preview-view > .markdown-preview-sizer > :is(.el-h2,.el-h3,.el-h4,.el-h5,.el-h6) {break-after:avoid}
              .np-reader.np-columns.np-brief > .markdown-preview-view > .markdown-preview-sizer > :is(.el-blockquote,.np-illustrated,.np-short-list,.np-lead,.el-hr),
              .np-reader.np-columns.np-brief > .markdown-preview-view > .markdown-preview-sizer > .np-lead > p {break-inside:avoid-column}
            }
        `);
        return sheet;
    } catch {
        // A window can disappear while a secondary pane is being moved.
        return null;
    } finally {
        host.remove();
    }
}

// Only selected Reading panes with the option enabled share the sheet.
// Do not keep a window alive, or remove styles owned by other plugins.
function bindColumns(state, doc) {
    if (state.columnDoc === doc) return;
    if (state.columnDoc) {
        const old = state.columnDoc;
        const layout = columnLayouts.get(old);
        if (--layout.users === 0 && layout.sheet) {
            old.adoptedStyleSheets = old.adoptedStyleSheets.filter(sheet => sheet !== layout.sheet);
        }
    }
    state.columnDoc = doc;
    if (!doc) return;
    if (!columnLayouts.has(doc)) columnLayouts.set(doc,{sheet:columnSheet(doc),users:0});
    const layout = columnLayouts.get(doc);
    if (++layout.users === 1 && layout.sheet) doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, layout.sheet];
}

// A CodeMirror extension supplies line attributes only. The Markdown, folds,
// selection and editable widgets all stay in Obsidian's native editor.
function pressEditorExtension(plugin) {
    const { editorInfoField, editorLivePreviewField } = require("obsidian");
    const { ViewPlugin, Decoration, EditorView } = require("@codemirror/view");
    function activeFile(view) {
        if (plugin.stopped || !view.state.field(editorLivePreviewField, false)) return null;
        const file = view.state.field(editorInfoField, false)?.file;
        return file && plugin.files.has(file.path) ? file : null;
    }

    function visibleLines(view, plan) {
        const doc = view.state.doc, ranges = [];
        let last = 0;
        for (const {from, to} of view.visibleRanges) {
            const first = Math.max(last + 1, doc.lineAt(from).number);
            const end = doc.lineAt(to).number;
            let current = sectionAt(plan, first - 1);
            for (let n = first; n <= end; n++) {
                while (plan[current + 1]?.line < n) current++;
                const item = plan[current];
                if (item) ranges.push(item.mark.range(doc.line(n).from));
            }
            last = end;
        }
        return Decoration.set(ranges);
    }
    const lines = ViewPlugin.fromClass(class {
        constructor(view) {
            this.view = view;
            this.decorations = Decoration.none;
            this.file = null;
            this.plan = [];
            this.refresh();
            plugin.editors.add(this);
        }
        // A metadata update may arrive after an edit or a file switch. Ask
        // for an empty transaction outside the current view update.
        schedule(changed, force) {
            const file = activeFile(this.view);
            if (changed && changed !== file) return;
            if (file === this.file && (!file || !force)) return;
            if (this.pending) return;
            this.pending = true;
            queueMicrotask(() => {
                if (!plugin.stopped && plugin.editors.has(this)) this.view.dispatch({});
            });
        }
        update(update) { this.refresh(update); }
        refresh(update) {
            const view = this.view, file = activeFile(view);
            const reload = file !== this.file || this.pending ||
                (update?.docChanged && !update.startState.doc.length && !!view.state.doc.length);
            this.pending = false;
            if (!reload && !update?.docChanged && !update?.viewportChanged) return;
            this.file = file;
            if (!file) {
                this.plan = [];
                this.decorations = Decoration.none;
                return;
            }
            if (reload) {
                const cache = plugin.app.metadataCache.getFileCache(file);
                const starts = articleStarts(cache?.headings ?? [], cache?.sections);
                this.plan = sectionPlan(starts).map(item => {
                    const attributes = {};
                    for (const key of ["type","body","density","layout","print"]) {
                        attributes["data-np-" + key] = String(item[key]);
                    }
                    return { line:item.line, mark:Decoration.line({attributes}) };
                });
            } else if (update.docChanged) {
                // Preserve section boundaries on Enter, paste and undo while
                // the metadata cache catches up. Ordinary typing is O(viewport).
                const before = update.startState.doc, after = view.state.doc;
                let multiline = before.lines !== after.lines;
                if (!multiline) update.changes.iterChanges((a,b,c,d,inserted) => {
                    if (inserted.lines > 1 || before.lineAt(a).number !== before.lineAt(b).number) multiline = true;
                });
                if (multiline) for (const item of this.plan) {
                    const pos = before.line(Math.min(item.line + 1, before.lines)).from;
                    item.line = after.lineAt(update.changes.mapPos(pos, 1)).number - 1;
                }
            }
            this.decorations = visibleLines(view, this.plan);
        }
        destroy() { plugin.editors.delete(this); }
    }, {decorations: value => value.decorations});
    // Keep wear on the sheet itself, away from the editable content.
    // Reuse the opening clipping's draw across mode switches and keystrokes.
    const stock = new WeakMap();
    const paper = EditorView.editorAttributes.of(view => {
        const file = activeFile(view);
        if (!file) return {};
        const seed = String(file.stat.ctime || file.path);
        if (stock.get(file)?.seed !== seed) stock.set(file, {seed, ...paperWear(seed, 0)});
        const wear = stock.get(file);
        const attrs = {
            class: plugin.settings.pictures ? "np-editor np-photos" : "np-editor",
            "data-np-paper": plugin.settings.paper,
            "data-np-stock": String(wear.stock)
        };
        if (wear.cup) attrs["data-np-cup"] = wear.cup;
        else if (wear.tear) attrs["data-np-tear"] = wear.tear;
        return attrs;
    });
    return [lines, paper];
}

const { Plugin, MarkdownView, TFile, TFolder, Notice, PluginSettingTab, setTooltip } = require("obsidian");

const defaults = { paper: "amber", columns: true, pictures: true };
const onLabel = "Show as newspaper";
const offLabel = "Remove newspaper layout";

function readSettings(saved) {
    const s = { ...defaults };
    if (["amber", "midnight", "mono"].includes(saved?.paper)) s.paper = saved.paper;
    for (const k of ["columns", "pictures"]) if (typeof saved?.[k] === "boolean") s[k] = saved[k];
    return s;
}

function readSelection(saved) {
    return new Set(Array.isArray(saved?.files) ? saved.files.filter(x => typeof x === "string" && /\.md$/i.test(x)) : []);
}

// Both file and folder operations must compare whole path components.
function moveSelection(files, oldPath, newPath, folder) {
    const next = new Set();
    for (const path of files) {
        if (folder ? path.startsWith(oldPath + "/") : path === oldPath) {
            if (newPath && (folder || /\.md$/i.test(newPath))) next.add(newPath + path.slice(oldPath.length));
        } else next.add(path);
    }
    return next;
}

class PressSettings extends PluginSettingTab {
    getSettingDefinitions() {
        return [
            { name: "Newsprint", control: {type:"dropdown", key:"paper", defaultValue:"amber",
                options:{amber:"Amber", midnight:"Midnight", mono:"Monochrome"}}},
            { name: "Newspaper columns",
              desc: "Use two columns in wide Reading panes. Live Preview always uses a single column.",
              control: {type:"toggle", key:"columns", defaultValue:true}},
            { name: "Monochrome illustrations",
              desc: "Only changes how pictures appear in a newspaper.",
              control: {type:"toggle", key:"pictures", defaultValue:true}}
        ];
    }
    async setControlValue(key, value) {
        if (!Object.hasOwn(defaults, key)) return;
        this.plugin.settings = readSettings({ ...this.plugin.settings, [key]: value });
        this.plugin.refresh(true);
        await this.plugin.persist();
    }
}

class NoirPress extends Plugin {
    async onload() {
        const data = await this.loadData();
        this.settings = readSettings(data);
        this.files = readSelection(data);
        this.locations = new WeakMap();
        // Keep only a weak association with native preview nodes. Read source
        // positions exclusively when decorating a selected note in Reading view.
        this.registerMarkdownPostProcessor((el, context) => {
            this.locations.set(el, context);
        });
        this.views = new Map();
        this.editors = new Set();
        this.writes = Promise.resolve();
        this.stopped = false;
        if (this.registerEditorExtension) this.registerEditorExtension(pressEditorExtension(this));
        this.addSettingTab(new PressSettings(this.app, this));
        this.addCommand({
            id: "toggle-newspaper", name: "Toggle newspaper for this note",
            icon:"newspaper",
            checkCallback: checking => {
                const view = this.app.workspace.getActiveViewOfType(MarkdownView);
                if (!view?.file || view.file.extension.toLowerCase() !== "md") return false;
                if (!checking) this.toggle(view.file);
                return true;
            }
        });
        const { workspace, vault, metadataCache } = this.app;
        this.registerEvent(workspace.on("file-menu", (menu, file) => {
            if (!(file instanceof TFile) || file.extension.toLowerCase() !== "md") return;
            menu.addItem(item => item.setIcon("newspaper")
                .setTitle(this.files.has(file.path) ? offLabel : onLabel)
                .onClick(() => this.toggle(file)));
        }));
        this.registerEvent(vault.on("rename", (file, old) => this.remap(file, old, file.path)));
        this.registerEvent(vault.on("delete", file => this.remap(file, file.path, null)));
        this.registerEvent(metadataCache.on("changed", file => {
            if (!this.files.has(file.path)) return;
            for (const editor of this.editors) editor.schedule(file, true);
            for (const [view, state] of this.views) if (view.file === file) this.paint(view, state, true);
        }));
        for (const event of ["layout-change", "file-open", "active-leaf-change"]) {
            this.registerEvent(workspace.on(event, () => this.refresh()));
        }
        workspace.onLayoutReady(() => this.refresh());
    }

    persist() {
        const snapshot = {
            ...this.settings,
            files: [...this.files].sort()
        };
        this.writes = this.writes.then(() => this.saveData(snapshot)).catch(() => {
            new Notice("Noir Press could not save note selections and settings.");
        });
        return this.writes;
    }

    remap(file, old, next) {
        const paths = moveSelection(this.files, old, next, file instanceof TFolder);
        if (paths.size === this.files.size && [...paths].every(path => this.files.has(path))) return;
        this.files = paths;
        this.refresh(true);
        void this.persist();
    }

    toggle(file) {
        if (this.stopped || !file || file.extension.toLowerCase() !== "md") return;
        const enabled = !this.files.has(file.path);
        if (enabled) this.files.add(file.path);
        else this.files.delete(file.path);
        this.refresh(true);
        void this.persist();
    }

    refresh(force = false) {
        if (this.stopped) return;
        for (const editor of this.editors) editor.schedule(null, force);
        const live = new Set(this.app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view).filter(v => v instanceof MarkdownView));
        for (const [view, state] of this.views) {
            if (live.has(view)) continue;
            this.dispose(state);
            this.views.delete(view);
        }
        for (const view of live) {
            let state = this.views.get(view);
            if (!state) {
                state = {};
                this.views.set(view, state);
            }
            if (!state.button || !view.containerEl.contains(state.button)) {
                state.button?.remove();
                state.button = view.addAction("newspaper", onLabel, () => this.toggle(view.file));
                state.button.classList.add("np-action");
            }
            const opened = state.file !== view.file;
            state.file = view.file;
            this.paint(view, state, force || opened || state.loading);
        }
    }

    paint(view, state, force) {
        const file = view.file;
        const selected = !!file && this.files.has(file.path);
        if (state.enabled !== selected || force || !state.button.hasAttribute("aria-pressed")) {
            state.button.classList.toggle("np-active", selected);
            state.button.setAttribute("aria-pressed", String(selected));
            setTooltip(state.button, selected ? offLabel : onLabel);
        }
        state.enabled = selected;
        const root = view.previewMode.containerEl;
        if (state.root && (!selected || state.root !== root)) this.clear(state);
        if (!selected) {
            state.loading = false;
            return;
        }
        bindColumns(state,this.settings.columns ? root.ownerDocument : null);
        if (!state.root) {
            state.root = root;
            const Observer = root.ownerDocument.defaultView.MutationObserver;
            state.observer = new Observer(() => this.attach(state));
            state.observer.observe(root, {childList:true, characterData:true, subtree:true});
            force = true;
        }
        if (force) {
            const source = view.getViewData();
            state.loading = file.stat.size > 0 && !source.length;
            state.file = file;
            const cache = this.app.metadataCache.getFileCache(file);
            state.wearSeed = String(file.stat.ctime || file.path);
            state.cuts = new Map();
            for (const section of cache?.sections ?? []) {
                if (section.type === "thematicBreak") state.cuts.set(section.position.start.line, state.cuts.size + 1);
            }
            state.cutLines = [...state.cuts.keys()].map(line=>({line}));
            state.headings = articleStarts(cache?.headings ?? [], cache?.sections);
            state.plan = sectionPlan(state.headings);
            state.lead = source.length >= 280 ? leadParagraph(cache?.sections, source) : null;
            root.classList.add("np-reader");
            root.dataset.npPaper = this.settings.paper;
            root.classList.toggle("np-photos", this.settings.pictures);
            root.classList.toggle("np-columns", this.settings.columns);
            // Keep the native virtual scroller in a single vertical flow for large notes.
            root.classList.toggle("np-brief", source.length < 3800 && source.split("\n", 50).length < 50);
            root.classList.toggle("np-short", source.length < 280);
        }
        this.attach(state);
    }

    attach(state) {
        const root = state.root;
        if (!root) return;
        const page = root.querySelector(":scope > .markdown-preview-view > .markdown-preview-sizer");
        if (!page) return;
        this.styleSections(page, state);
        const wide = root.classList.contains("np-columns") && !root.classList.contains("np-brief");
        decorateParagraphs(page,state.wearSeed,wide);
        const win = root.ownerDocument.defaultView;
        if (state.paper !== page) {
            state.resize?.disconnect();
            state.paper = page;
            if (win.ResizeObserver) {
                state.resize = new win.ResizeObserver(() => sizePaper(page));
                state.resize.observe(page);
            }
        }
        // Electron pauses animation frames in an occluded window. Size any
        // mounted sheets there too, e.g. for a Reading view opened in back.
        if (root.ownerDocument.hidden) {
            if (page.childElementCount) sizePaper(page);
        } else if (win.requestAnimationFrame && !state.frame) {
            state.frame = win.requestAnimationFrame(() => {
                state.frame = null;
                if (state.root && state.paper) sizePaper(state.paper);
            });
        }
    }

    styleSections(page, state) {
        // Only top-level blocks belong to this note. Never traverse a nested
        // transclusion, callout or code block looking for more headings.
        const blocks = Array.from(page.children).filter(el => !el.classList.contains("mod-ui") && /(?:^|\s)el-/.test(el.className));
        let headings = state.headings ?? [];
        let plan = state.plan ?? [];
        const cached = headings.length > 0;
        if (!cached) {
            headings = [];
            const sections = [];
            for (const [line, block] of blocks.entries()) {
                const h = headingOf(block);
                const position = {start:{line}};
                if (h) headings.push({...h, position});
                sections.push({position, type:h ? "heading" : block.classList.contains("el-hr") ? "thematicBreak" : "other"});
            }
            headings = articleStarts(headings, sections);
            plan = sectionPlan(headings);
        }
        const header = page.querySelector(":scope > .mod-header");
        page.classList.toggle("np-complete",!!header && !!page.querySelector(":scope > .mod-footer"));
        let wear = paperWear(state.wearSeed,0);
        if (header) decoratePaper(header,wear);
        setMark(page,"npFirst",wear.stock);
        let current = -1, clipping = 0;
        for (const [index, block] of blocks.entries()) {
            const heading = headingOf(block);
            const context = this.locations.get(block) ?? this.locations.get(block.firstElementChild);
            let line;
            const divider = block.classList.contains("el-hr");
            if ((cached || state.lead || divider) && context?.sourcePath === state.file?.path && context?.getSectionInfo) {
                const el = this.locations.has(block) ? block : block.firstElementChild;
                line = context.getSectionInfo(el)?.lineStart;
            }
            const sheet = state.cutLines?.length && Number.isInteger(line) && line >= 0
                ? sectionAt(state.cutLines,line)+1 : divider ? clipping+1 : clipping;
            if (sheet !== clipping) {
                clipping = sheet;
                wear = paperWear(state.wearSeed,clipping);
                if (!index && !divider && !header) setMark(page,"npFirst",wear.stock);
            }
            if (divider) decoratePaper(block,wear);
            else if (block.dataset.npStock) decoratePaper(block,null);
            markMaterial(block);
            const tilt = wear.tilt && !divider && state.root.classList.contains("np-brief")
                && !block.querySelector(".markdown-embed,.callout,iframe,video");
            setMark(block,"npTilt",tilt ? wear.tilt : null);
            if (!cached) current = sectionAt(plan, index);
            else if (Number.isInteger(line) && line >= 0) current = sectionAt(plan, line);
            else if (divider) {
                if (headings[current + 1]?.cut) current++;
            } else if (heading) {
                // Already-rendered panes can predate plugin activation. Track
                // their native heading sequence until source positions arrive.
                const same = h => h.level === heading.level && h.heading === heading.heading;
                let next = current + 1;
                if (!headings[next] || !same(headings[next])) {
                    const found = headings.findIndex((h, i) => i > current && same(h));
                    if (found >= 0) next = found;
                }
                current = next;
            }
            decorateBlock(block, plan[current]);
            if (block.classList.contains("el-p")) {
                const lead = state.lead;
                const matched = !!lead && (Number.isInteger(line) && line >= 0
                    ? line === lead.line
                    : current === sectionAt(plan, lead.line) && block.textContent.trim() === lead.text);
                block.classList.toggle("np-lead", matched);
            }
        }
    }

    clear(state) {
        bindColumns(state,null);
        state.observer?.disconnect();
        state.resize?.disconnect();
        if (state.frame) state.root.ownerDocument.defaultView.cancelAnimationFrame(state.frame);
        state.frame = state.resize = state.paper = state.wearSeed = state.cuts = state.cutLines = null;
        if (state.root) {
            state.root.classList.remove("np-reader", "np-photos", "np-columns", "np-brief", "np-short");
            delete state.root.dataset.npPaper;
            const page = state.root.querySelector(":scope > .markdown-preview-view > .markdown-preview-sizer");
            if (page) {
                page.classList.remove("np-complete");
                delete page.dataset.npFirst;
                page.style?.removeProperty("--np-wash");
                for (const el of page.querySelectorAll("[data-np-accent],[data-np-film],[data-np-mount]")) {
                    delete el.dataset.npAccent;
                    delete el.dataset.npFilm;
                    delete el.dataset.npMount;
                }
            }
            if (page) for (const block of page.children) {
                if (block.dataset.npType !== undefined) decorateBlock(block, null);
                if (block.dataset.npStock || block.dataset.npCup || block.dataset.npTear || block.dataset.npPatina) decoratePaper(block, null);
                block.classList.remove("np-film-row","np-photo-row","np-italic-row","np-prose","np-illustrated",
                    "np-short-list","np-plain-list","np-quote","np-table");
                delete block.dataset.npTilt;
            }
            for (const c of ["np-wide-text", "np-italic", "np-figure", "np-lead", "np-faded", "np-drop-cap"]) {
                state.root.querySelectorAll("." + c).forEach(p => p.classList.remove(c));
            }
        }
        state.root = state.observer = state.headings = state.plan = state.lead = null;
    }

    dispose(state) {
        this.clear(state);
        state.button?.remove();
    }

    onunload() {
        this.stopped = true;
        this.editors.clear();
        for (const state of this.views.values()) this.dispose(state);
        this.views.clear();
    }
}

module.exports = NoirPress;
