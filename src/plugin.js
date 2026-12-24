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
