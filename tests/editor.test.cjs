"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const main = path.join(__dirname, "../main.js");
const source = fs.readFileSync(main, "utf8");
const tick = () => new Promise(resolve => setImmediate(resolve));
const file = {path:"Archive/Case.md", extension:"md", stat:{ctime:123}};
const other = {...file, path:"Reports/Case.md"};
const infoField = Symbol("editorInfoField"), liveField = Symbol("editorLivePreviewField");

// CodeMirror offsets count UTF-16 code units. Line numbers start at 1, but
// Obsidian's section cache uses 0. Exercise both, including an astral glyph.
function documentOf(text) {
    let from = 0;
    const lines = text.split("\n").map((text, i) => {
        const line = {from, to:from+text.length, text, number:i+1, length:text.length};
        from = line.to + 1;
        return line;
    });
    return {
        length:text.length, lines:lines.length,
        line(n) { assert.ok(n > 0 && n <= lines.length); return lines[n-1]; },
        lineAt(pos) { assert.ok(pos >= 0 && pos <= text.length); return lines.find(l => l.to >= pos); }
    };
}
const note = [
    "# Night edition", "At the pier 🌙",
    "## Shift", "- Check the keys", "    - Compare the numbers", "1. Hand over the shift",
    "### Witnesses", "- [ ] Cashier", "- [x] Night watchman",
    "", "---", "", "New message.",
    "", "***", "", "## Shift", "- Another department"
].join("\n");
const section = (line,type) => ({type,position:{start:{line},end:{line}}});
const heading = (line,level,heading) => ({...section(line,"heading"),level,heading});
const cache = {
    headings:[heading(0,1,"Night edition"),heading(2,2,"Shift"),heading(6,3,"Witnesses"),heading(16,2,"Shift")],
    sections:[section(0,"heading"),section(1,"paragraph"),section(2,"heading"),section(3,"list"),
        section(6,"heading"),section(7,"list"),section(10,"thematicBreak"),section(12,"paragraph"),
        section(14,"thematicBreak"),section(16,"heading"),section(17,"list")]
};

// No DOM mutation or Markdown rendering in this harness. Capture only the
// attributes and immutable line decorations delivered by the real extension.
const Decoration = {
    none:[],
    line(spec) { return {range:from => ({from, spec})}; },
    set(ranges) { return Array.from(ranges); }
};
const ViewPlugin = {fromClass: (implementation, spec) => ({implementation, spec})};
const EditorView = {editorAttributes:{of:fn => ({attributes:fn})}};
class MarkdownView {}
class Plugin {
    constructor(app) { this.app = app; }
    async loadData() { return {files:[file.path]}; }
    async saveData(snapshot) { this.lastSaved = snapshot; }
    registerEditorExtension(extensions) { this.extensions = extensions; }
    registerEvent() {}
    registerMarkdownPostProcessor() {}
    addSettingTab(tab) { this.tab = tab; }
    addCommand() {}
}
async function setup() {
    const modules = {
        obsidian:{Plugin, MarkdownView, editorInfoField:infoField, editorLivePreviewField:liveField,
            PluginSettingTab:class {constructor(app,plugin) {this.plugin = plugin;}}},
        "@codemirror/view":{EditorView, ViewPlugin, Decoration}
    };
    const sandbox = {module:{},queueMicrotask,require:id => {
        assert.ok(Object.hasOwn(modules,id), "Unexpected dependency "+id);
        return modules[id];
    }};
    const {NoirPress, articleStarts, sectionPlan} = vm.runInNewContext(source+
        "\n;({NoirPress,articleStarts,sectionPlan})",sandbox,{filename:main});
    const workspace = new EventEmitter(), metadataCache = new EventEmitter();
    workspace.onLayoutReady = fn => fn();
    workspace.getLeavesOfType = () => [];
    metadataCache.current = cache;
    metadataCache.getFileCache = f => f === file ? metadataCache.current : null;
    const plugin = new NoirPress({workspace,vault:new EventEmitter(),metadataCache});
    await plugin.onload();
    const ext = plugin.extensions.find(x => x.implementation);
    const attrs = plugin.extensions.find(x => x.attributes).attributes;
    function open({text=note, active=file, live=true, visible} = {}) {
        const info = Object.assign(new MarkdownView(),{file:active,editor:{}});
        function state(doc) {
            const fields = new Map([[infoField,info],[liveField,live]]);
            return {doc,field:k => fields.get(k)};
        }
        const doc = documentOf(text);
        const view = {
            state:state(doc),visibleRanges:visible ?? [{from:0,to:doc.length}],
            dispatches:0,
            dispatch(spec) {
                this.dispatches++;
                assert.equal(spec.changes,undefined,"Styling modified the document");
                assert.equal(spec.selection,undefined,"Styling moved the selection");
                update();
            }
        };
        const instance = new ext.implementation(view);
        function update({mode=live, nextFile=info.file, doc=view.state.doc, ranges, changes} = {}) {
            const startState = view.state;
            live = mode;
            info.file = nextFile;
            view.state = state(doc);
            if (ranges) view.visibleRanges = ranges;
            instance.update({view, startState, state:view.state,
                docChanged:doc !== startState.doc, viewportChanged:!!ranges, changes});
        }
        function marks() {
            const ranges = ext.spec.decorations(instance);
            const result = new Map();
            let last = -1;
            for (const {from,spec} of ranges) {
                assert.ok(from > last, "Each visible line has one sorted decoration at most");
                last = from;
                const line = view.state.doc.lineAt(from);
                assert.equal(from,line.from,"A line decoration must start at the line boundary");
                result.set(line.number-1,{...spec.attributes});
            }
            return result;
        }
        return {view,update,marks,attributes:() => attrs(view) ?? {},destroy:() => instance.destroy()};
    }
    return {plugin,open,metadataCache,plan:sectionPlan(articleStarts(cache.headings,cache.sections))};
}
function enabled(editor) {
    assert.match(editor.attributes().class, /\bnp-editor\b/);
    assert.ok(editor.marks().size);
}
function plain(editor) {
    assert.doesNotMatch(editor.attributes().class ?? "", /\bnp-editor\b/);
    assert.equal(editor.attributes()["data-np-paper"],undefined);
    assert.equal(editor.marks().size,0);
}
const axes = ["type","body","density","layout","print"];
function typeAt(marks,line) {
    assert.ok(marks.has(line),"No decoration for line "+line);
    return axes.map(axis => marks.get(line)["data-np-"+axis]);
}
test("Only selected Live Preview notes get paper, including when a pane is reused", async () => {
    const {open} = await setup();
    const a = open(), b = open({active:other});
    enabled(a);
    plain(b);
    plain(open({active:null}));
    plain(open({live:false}));
    a.update({mode:false});
    plain(a);
    a.update({mode:true});
    enabled(a);
    a.update({nextFile:other});
    plain(a);
    b.update({nextFile:file});
    enabled(b);
});
test("Lists, tasks and clippings inherit the same article choices as Reading view", async () => {
    const {open,plan} = await setup();
    const marks = open().marks();
    const groups = [[0,1],[2,3,4,5],[6,7,8],[12],[16,17]];
    assert.equal(plan.length,groups.length);
    groups.forEach((lines,i) => {
        const expected = axes.map(axis => String(plan[i][axis]));
        for (const line of lines) assert.deepEqual(typeAt(marks,line),expected);
    });
    const fonts = groups.map(lines => Number(marks.get(lines.at(-1))["data-np-body"]));
    for (let i=2;i<fonts.length;i++) {
        const slice = fonts.slice(i-2,i+1);
        assert.ok(slice.some(n => n < 3) && slice.some(n => n >= 3));
    }
});
test("Folded and partially visible lines retain their styles without duplicate decorations", async () => {
    const {open} = await setup();
    const editor = open(), full = editor.marks(), doc = editor.view.state.doc;
    const a = doc.line(4), b = doc.line(8);
    editor.update({ranges:[
        {from:a.from+1,to:a.from+3}, {from:a.from+5,to:a.to},
        {from:b.from+2,to:b.to}, {from:doc.line(18).from,to:doc.length}
    ]});
    const partial = editor.marks();
    assert.deepEqual([...partial.keys()],[3,7,17]);
    for (const [line,attributes] of partial) assert.deepEqual(attributes,full.get(line));
    editor.update({ranges:[{from:0,to:doc.length}]});
    assert.deepEqual(editor.marks(), full);
});
test("Changing paper and toggling a file updates every open pane without a text transaction", async () => {
    const {open,plugin} = await setup();
    const a = open(), b = open(), c = open({active:other});
    await plugin.tab.setControlValue("paper","midnight");
    await plugin.tab.setControlValue("pictures",false);
    await tick();
    for (const editor of [a,b]) {
        assert.equal(editor.attributes()["data-np-paper"],"midnight");
        assert.doesNotMatch(editor.attributes().class,/\bnp-photos\b/);
        assert.ok(editor.view.dispatches > 0);
    }
    plain(c);
    plugin.toggle(file);
    await tick();
    plain(a);
    plain(b);
    plain(c);
    plugin.toggle(file);
    await tick();
    enabled(a);
    enabled(b);
    plain(c);
    assert.deepEqual(a.marks(),b.marks());
});
test("Late metadata applies after opening an uncached note", async () => {
    const {open,metadataCache,plan} = await setup();
    metadataCache.current = null;
    const editor = open();
    metadataCache.current = cache;
    metadataCache.emit("changed",file);
    await tick();
    assert.deepEqual(typeAt(editor.marks(),7),axes.map(axis => String(plan[2][axis])));
});
test("A pane created before its text loads retains all cached heading positions", async () => {
    const {open} = await setup();
    const expected = open().marks();
    const editor = open({text:""});
    const doc = documentOf(note);
    // CodeMirror maps offset zero past the entire insertion with assoc=1.
    // Loading must use the existing heading positions, not map them as edits.
    const changes = {mapPos:(pos,assoc=-1) => assoc < 0 ? 0 : doc.length};
    editor.update({doc,changes,ranges:[{from:0,to:doc.length}]});
    assert.deepEqual(editor.marks(),expected);
});
test("Enter and undo immediately above a heading preserve its type before the cache updates", async () => {
    const {open} = await setup();
    const editor = open(), prev = editor.marks();
    const offset = note.indexOf("###"), extra = "2. Record the time\n";
    const doc = documentOf(note.slice(0,offset)+extra+note.slice(offset));
    const changes = {mapPos:(pos,assoc=-1) => pos < offset || (pos === offset && assoc < 0) ? pos : pos+extra.length};
    editor.update({doc,changes,ranges:[{from:0,to:doc.length}]});
    const current = editor.marks();
    assert.deepEqual(typeAt(current,6),typeAt(prev,5));
    for (const line of [6,7,8,12,16,17]) assert.deepEqual(typeAt(current,line+1),typeAt(prev,line));
    const undo = {mapPos:pos => pos <= offset ? pos : Math.max(offset,pos-extra.length)};
    editor.update({doc:documentOf(note),changes:undo,ranges:[{from:0,to:note.length}]});
    assert.deepEqual(editor.marks(),prev);
});
test("Inline typing keeps every section stable without reloading the metadata", async () => {
    const {open,metadataCache} = await setup();
    const editor = open(), before = editor.marks(), offset = note.indexOf("keys");
    const inserted = "spare ";
    const doc = documentOf(note.slice(0,offset)+inserted+note.slice(offset));
    metadataCache.getFileCache = () => assert.fail("Unnecessary lookup during ordinary typing");
    const changes = {
        iterChanges(fn) { fn(offset,offset,offset,offset+inserted.length,documentOf(inserted)); },
        mapPos(pos) { return pos >= offset ? pos+inserted.length : pos; }
    };
    editor.update({doc,changes,ranges:[{from:0,to:doc.length}]});
    assert.deepEqual(editor.marks(),before);
    editor.update();
    assert.deepEqual(editor.marks(),before);
});
test("Queued metadata updates are coalesced and skip closed editors and other notes", async () => {
    const {open,plugin,metadataCache} = await setup();
    const a = open(), b = open(), c = open({active:other});
    for (let i=0;i<4;i++) metadataCache.emit("changed",file);
    b.destroy();
    await tick();
    assert.equal(a.view.dispatches,1);
    assert.equal(b.view.dispatches,0);
    assert.equal(c.view.dispatches,0);
    metadataCache.emit("changed",file);
    plugin.onunload();
    await tick();
    assert.equal(a.view.dispatches,1);
    assert.equal(plugin.editors.size,0);
    assert.equal(plugin.lastSaved,undefined);
});
test("An empty file gets paper and no synthetic heading or text", async () => {
    const {open,metadataCache} = await setup();
    metadataCache.current = {};
    const editor = open({text:""});
    assert.equal(editor.attributes()["data-np-paper"],"amber");
    assert.equal(editor.view.state.doc.length,0);
    assert.equal(editor.marks().size,0);
});
