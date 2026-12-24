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
