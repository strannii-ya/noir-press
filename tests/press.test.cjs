"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const pluginFile = path.resolve(__dirname, "../main.js");
const source = fs.readFileSync(pluginFile, "utf8");
const plain = x => JSON.parse(JSON.stringify(x));
class TFolder { constructor(path) { this.path = path; } }
class TFile {
    constructor(path, content = "") {
        this.path = path;
        this.content = content;
        this.stat = { ctime: new Date(2024, 1, 29, 15, 20).getTime() };
    }
    get extension() { return this.path.split(".").pop(); }
    get basename() { return path.basename(this.path, "." + this.extension); }
}
class ElementStub {
    constructor(classes = "") {
        this.classes = new Set(classes.split(" ").filter(Boolean));
        this.classList = {
            add: (...args) => args.forEach(a => this.classes.add(a)),
            remove: (...args) => args.forEach(a => this.classes.delete(a)),
            contains: x => this.classes.has(x),
            toggle: (x, on) => on ? this.classes.add(x) : this.classes.delete(x)
        };
        this.attrs = {};
        this.dataset = {};
        this.children = [];
        this.textContent = "";
        this.ownerDocument = doc;
    }
    set className(value) { this.classes = new Set(value.split(" ")); }
    get className() { return [...this.classes].join(" "); }
    appendChild(el) { el.remove(); this.children.push(el); el.parentElement = this; return el; }
    prepend(el) { el.remove(); this.children.unshift(el); el.parentElement = this; }
    hasAttribute(k) { return Object.hasOwn(this.attrs, k); }
    setAttribute(k,v) { this.attrs[k] = v; }
    remove() {
        if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this),1);
        this.parentElement = undefined;
    }
    contains(node) { return node === this || this.children.some(c => c.contains(node)); }
    querySelectorAll(selector) {
        const descendants = el => el.children.flatMap(c => [c,...descendants(c)]);
        if (selector.startsWith(".")) return descendants(this).filter(el => el.classes.has(selector.slice(1)));
        if (selector.includes(".el-p")) return this.children.filter(el => el.classes.has("el-p")).flatMap(el => el.children);
        return [];
    }
    querySelector(selector) {
        const steps = selector.replace(/^:scope > /, "").split(" > ");
        let current = this;
        for (const step of steps) current = current?.children.find(el => el.classes.has(step.slice(1)));
        return current;
    }
}
const doc = {
    createElement() { return new ElementStub(); },
    defaultView: { MutationObserver: class {
        constructor(fn) { this.refresh = fn; }
        observe(target) { this.target = target; target.watcher = this; }
        disconnect() { delete this.target.watcher; }
    }}
};
class MarkdownView {
    constructor(file, mode = "source") {
        this.file = file;
        this.mode = mode;
        this.containerEl = new ElementStub();
        const root = this.containerEl.appendChild(new ElementStub("markdown-reading-view"));
        this.previewMode = { containerEl:root };
        this.page = root.appendChild(new ElementStub("markdown-preview-view")).appendChild(new ElementStub("markdown-preview-sizer"));
        this.header = this.page.appendChild(new ElementStub("mod-header"));
        this.calls = [];
        this.leaf = {
            view: this,
            getViewState: () => ({ type: "markdown", state: { file: this.file?.path, mode:this.mode, extra:7 }, pinned:true }),
            setViewState: async state => { this.calls.push(state); this.mode = state.state.mode; }
        };
    }
    getMode() { return this.mode; }
    getViewData() { return this.file.content; }
    addAction(icon, title, cb) {
        const el = this.containerEl.appendChild(new ElementStub("view-action"));
        el.click = cb;
        return el;
    }
    get active() { return this.previewMode.containerEl.classes.has("np-reader"); }
    get button() { return this.containerEl.querySelector(".np-action"); }
}
class Plugin {
    constructor(app) { this.app = app; }
    async loadData() { return this.app.initial; }
    async saveData(snapshot) { this.app.writes.push(plain(snapshot)); }
    addCommand(command) {
        this.commands ??= new Map();
        assert.equal(this.commands.has(command.id),false,"duplicate command "+command.id);
        this.commands.set(command.id,command);
        if (command.id === "toggle-newspaper") this.command = command;
    }
    addSettingTab(tab) { this.tab = tab; }
    registerMarkdownPostProcessor(fn) {
        this.processors ??= [];
        this.processors.push(fn);
        return fn;
    }
    registerEvent() {}
}
class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; } }
async function setup({files = ["left/a.md","right/a.md"], initial = {}, locale = "en", views} = {}) {
    const notifications = [], writes = [];
    const workspace = new EventEmitter(), vault = new EventEmitter(), metadataCache = new EventEmitter();
    views ??= files.map(p => new MarkdownView(new TFile(p)));
    workspace.active = views[0];
    workspace.onLayoutReady = fn => fn();
    workspace.getActiveViewOfType = klass => workspace.active instanceof klass ? workspace.active : null;
    workspace.getLeavesOfType = () => views.map(view => view.leaf);
    metadataCache.getFileCache = file => file ? {frontmatter:file.meta,headings:file.headings ?? [],sections:file.sections} : null;
    vault.getFileByPath = filePath => views.find(view => view.file?.path === filePath)?.file ?? null;
    metadataCache.getCache = filePath => metadataCache.getFileCache(vault.getFileByPath(filePath));
    const obsidian = {
        Plugin, PluginSettingTab, TFile, TFolder, MarkdownView,
        setTooltip(el, text) { el.title = text; },
        getLanguage() { return locale; },
        Notice: class { constructor(message) { notifications.push(message); } }
    };
    const sandbox = {module:{},queueMicrotask,setTimeout,clearTimeout,require:id => { assert.equal(id,"obsidian"); return obsidian; }};
    vm.runInNewContext(source + "\nglobalThis.testSectionPlan = sectionPlan; globalThis.testPaperWear = paperWear;", sandbox, {filename:pluginFile});
    const PluginClass = sandbox.module.exports;
    const plugin = new PluginClass({ workspace,vault,metadataCache,initial,writes });
    await plugin.onload();
    return {plugin,workspace,vault,metadataCache,views,writes,notifications,sectionPlan:sandbox.testSectionPlan,paperWear:sandbox.testPaperWear};
}
test("No opt-in on install. Availability check is pure and action affects only active note with same basename", async () => {
    const {plugin,views:[a,b],writes} = await setup();
    assert.deepEqual([...plugin.commands.keys()],["toggle-newspaper"]);
    assert.equal(plugin.command.checkCallback(true),true);
    assert.deepEqual([...plugin.files],[]);
    assert.equal(a.active || b.active,false);
    assert.equal(writes.length,0);
    assert.equal(plugin.command.checkCallback(false),true);
    assert.equal(a.active,true);
    assert.equal(b.active,false);
    assert.equal(a.mode,"source");
    assert.equal(a.calls.length,0);
    assert.equal(b.mode,"source");
    assert.equal(a.button.attrs["aria-pressed"],"true");
    assert.equal(b.button.attrs["aria-pressed"],"false");
    assert.deepEqual([...plugin.files],["left/a.md"]);
    a.button.click();
    assert.equal(a.active,false);
    assert.equal(a.header.children.length,0);
    assert.equal(a.previewMode.containerEl.watcher,undefined);
    assert.equal(a.previewMode.containerEl.dataset.npPaper,undefined);
    await plugin.writes;
    assert.deepEqual(writes.map(x=>x.files),[["left/a.md"],[]]);
});
test("Command ignores an empty pane, non-Markdown pane, missing file and unsupported extension", async () => {
    const {plugin,workspace} = await setup();
    for (const active of [null, {}, new MarkdownView(null), new MarkdownView(new TFile("a.canvas"))]) {
        workspace.active = active;
        assert.equal(plugin.command.checkCallback(false),false);
    }
    assert.equal(plugin.files.size,0);
});
test("Context menu selects the target, leaves the active document alone, excludes folders and attachments", async () => {
    const {workspace,plugin,views:[a,b]} = await setup();
    const menu = {entries:[],addItem(fn) {
        const item = {setIcon(){return this;},setTitle(x){this.title=x;return this;},onClick(fn){this.click=fn;return this;}};
        fn(item); this.entries.push(item);
    }};
    const show = file => workspace.emit("file-menu",menu,file,"file-explorer");
    show(new TFolder("a")); show(new TFile("a.svg")); show(b.file);
    assert.equal(menu.entries.length,1);
    menu.entries[0].click();
    assert.equal(a.active,false);
    assert.equal(a.mode,"source");
    assert.equal(b.active,true);
    show(b.file);
    assert.notEqual(menu.entries[1].title,menu.entries[0].title);
    assert.equal(menu.entries.length,2);
    menu.entries[1].click();
    assert.equal(plugin.files.size,0);
    assert.equal(b.active,false);
});
test("Selected notes open and reopen in the mode chosen by Obsidian", async () => {
    const {workspace,views:[a,b]} = await setup({initial:{files:["left/a.md"]}});
    assert.equal(a.mode,"source");
    a.mode = "source";
    workspace.emit("active-leaf-change");
    workspace.emit("layout-change");
    await Promise.resolve();
    assert.equal(a.mode,"source");
    const aFile = a.file;
    a.file = b.file;
    workspace.emit("file-open",b.file);
    assert.equal(a.active,false);
    assert.equal(a.header.children.length,0);
    a.file = aFile;
    workspace.emit("file-open",aFile);
    await Promise.resolve();
    assert.equal(a.mode,"source");
    assert.equal(a.active,true);
    assert.equal(b.active,false);
});
test("Both panes agree and a rebuilt header never receives generated text", async () => {
    const file = new TFile("same.md","Text"), a = new MarkdownView(file), b = new MarkdownView(file);
    const {plugin,metadataCache} = await setup({views:[a,b]});
    a.button.click();
    assert.ok(a.active && b.active);
    const header = a.header;
    header.remove();
    const replacement = a.page.appendChild(new ElementStub("mod-header"));
    const watcher = a.previewMode.containerEl.watcher;
    watcher?.refresh(); watcher?.refresh();
    assert.equal(replacement.children.length,0);
    assert.equal(header.children.length,0);
    metadataCache.emit("changed",file);
    assert.equal(replacement.children.length,0);
    assert.equal(replacement.textContent,"");
    b.button.click();
    assert.equal(a.active || b.active,false);
    assert.equal(plugin.files.size,0);
});
test("Changes to a file, an exact folder and a folder with a similar name stay separate",async () => {
    const {plugin,vault,writes} = await setup({views:[],initial:{files:["F/a.md","F/Q/x.md","Foo/a.md","other.MD"]}});
    vault.emit("rename",new TFile("F/b.md"),"F/a.md");
    vault.emit("rename",new TFolder("Moved"),"F");
    assert.deepEqual([...plugin.files].sort(),["Foo/a.md","Moved/Q/x.md","Moved/b.md","other.MD"]);
    vault.emit("rename",new TFile("Moved/b.txt"),"Moved/b.md");
    vault.emit("delete",new TFolder("Moved"));
    vault.emit("delete",new TFile("other.MD"));
    vault.emit("delete",new TFolder("F"));
    vault.emit("delete",new TFile("unrelated.md"));
    await plugin.writes;
    assert.equal(writes.length,5);
    assert.deepEqual(writes.at(-1).files,["Foo/a.md"]);
});
test("Modified settings and the per-file opt-in survive persistence and reload, unsupported settings and file entries are ignored", async () => {
    const {plugin,views:[a,b],writes} = await setup({initial:{files:["left/a.md","left/a.md",null,3,"x.canvas"],variations:{"left/a.md":14},paper:"bad",language:"ru",columns:[],title:"Legacy masthead",pictures:0}});
    assert.deepEqual(plain(plugin.settings),{paper:"amber",columns:true,pictures:true});
    assert.equal(plugin.files.size,1);
    await plugin.tab.setControlValue("paper","mono");
    await plugin.tab.setControlValue("pictures",false);
    await plugin.tab.setControlValue("columns",false);
    await plugin.tab.setControlValue("title","Local news");
    await plugin.tab.setControlValue("language","ru");
    await plugin.tab.setControlValue("files",["right/a.md"]);
    assert.equal(writes.length,3);
    assert.deepEqual(writes.at(-1),{paper:"mono",columns:false,pictures:false,files:["left/a.md"]});
    assert.deepEqual(Array.from(plugin.tab.getSettingDefinitions(), d=>d.control.key).sort(), ["columns","paper","pictures"]);
    assert.equal(b.active,false);
    assert.equal(a.previewMode.containerEl.dataset.npPaper,"mono");
    assert.equal(a.previewMode.containerEl.classes.has("np-photos"),false);
    const reloaded = await setup({initial:writes.at(-1)});
    assert.equal(reloaded.views[0].active,true);
    assert.equal(reloaded.views[1].active,false);
    assert.deepEqual(plain(reloaded.plugin.settings),plain(plugin.settings));
    assert.deepEqual([...reloaded.plugin.files],["left/a.md"]);
});
function mountedText(el) {
    return [el.textContent,...el.children.flatMap(mountedText)];
}
function allNodes(el) {
    return [el,...el.children.flatMap(allNodes)];
}
function checkNote(view) {
    const root = view.previewMode.containerEl;
    const before = allNodes(root);
    const original = view.file.content;
    const text = mountedText(root);
    const meta = structuredClone(view.file.meta);
    return () => {
        assert.equal(view.file.content,original,"changed Markdown source");
        assert.deepEqual(view.file.meta,meta,"changed note metadata");
        assert.deepEqual(mountedText(root),text,"inserted or changed visible page content");
        const nodes = allNodes(root);
        assert.equal(nodes.length,before.length);
        nodes.forEach((node,i) => assert.equal(node,before[i],"replaced an Obsidian DOM node"));
    };
}
for (const [label,blocks] of [
    ["empty note",[]],
    ["note without a heading",[["p","First, rain."],["p","Then footsteps."]]],
    ["document with an author heading and quotation",[["h1","The last ferry"],["p","At the pier."],["blockquote","Do you hear that?"]]],
    ["long paragraph",[["p","Footsteps on the cobblestones. ".repeat(260)]]],
]) test(label + " uses only the document’s own words across toggles, settings, reload, and cleanup",async () => {
    const file = new TFile("Filename should never be injected.md",blocks.map(([tag,text]) => (
        (tag === "h1" ? "# " : tag === "blockquote" ? "> " : "") + text
    )).join("\n\n"));
    file.meta = {issue:17,date:"1937-11-17",title:"Do not add this title"};
    file.headings = blocks.flatMap(([tag,text],index) => /^h[1-6]$/.test(tag) ? [heading(text,Number(tag.slice(1)),index*2)] : []);
    const view = new MarkdownView(file,"preview");
    for (const [tag,text] of blocks) {
        const node = view.page.appendChild(new ElementStub("el-"+tag)).appendChild(new ElementStub());
        node.tagName = tag.toUpperCase();
        node.textContent = text;
    }
    const unchanged = checkNote(view);
    const {plugin,workspace,metadataCache,writes} = await setup({views:[view],initial:{title:"Ignore me",language:"ru"}});
    unchanged();
    view.button.click();
    assert.ok(view.active);
    unchanged();
    metadataCache.emit("changed",file);
    workspace.emit("layout-change");
    view.previewMode.containerEl.watcher?.refresh();
    unchanged();
    await plugin.tab.setControlValue("paper","midnight");
    unchanged();
    await plugin.tab.setControlValue("columns",false);
    unchanged();
    plugin.onunload();
    unchanged();
    assert.equal(view.active,false);
    assert.ok(allNodes(view.previewMode.containerEl).every(node=>![...node.classes].some(cls=>cls.startsWith("np-"))));
    const next = await setup({views:[view],initial:writes.at(-1)});
    assert.ok(view.active);
    unchanged();
    view.button.click();
    assert.equal(view.active,false);
    unchanged();
    await next.plugin.writes;
    assert.deepEqual(next.writes.at(-1).files,[]);
});
test("Saving is serialized and a failed write does not break the next toggle", async () => {
    const {plugin,views:[a,b],writes,notifications} = await setup();
    let fail = true;
    const save = plugin.saveData.bind(plugin);
    plugin.saveData = async data => {
        if (fail) {fail = false; throw new Error("test");}
        await save(data);
    };
    a.button.click(); b.button.click(); a.button.click();
    await plugin.writes;
    assert.equal(notifications.length,1);
    assert.deepEqual(writes.map(x=>x.files),[["left/a.md","right/a.md"],["right/a.md"]]);
});
test("Stale leaf state or a tab switched before the queued callback cannot force another file to preview",async () => {
    const {workspace,views:[a,b]} = await setup();
    a.leaf.getViewState = () => ({type:"markdown",state:{file:"stale.md"}});
    a.button.click();
    assert.equal(a.mode,"source");
    const selected = a.file;
    b.file = selected;
    workspace.emit("file-open",selected);
    b.file = new TFile("other.md");
    workspace.emit("file-open",b.file);
    await Promise.resolve();
    assert.equal(b.mode,"source");
    assert.equal(b.active,false);
});
test("Closing a pane and unloading remove injected elements and disconnect observers; later events cannot revive them", async () => {
    const {plugin,workspace,views} = await setup();
    const [a,b] = views;
    a.button.click(); b.button.click();
    views.pop();
    workspace.emit("layout-change");
    assert.equal(b.button,undefined);
    assert.equal(b.active,false);
    assert.equal(a.active,true);
    plugin.onunload();
    workspace.emit("layout-change");
    for (const view of [a,b]) {
        assert.equal(view.button,undefined);
        assert.equal(view.active,false);
        assert.equal(view.previewMode.containerEl.watcher,undefined);
        assert.equal(view.header.children.length,0);
    }
});
test("Open and selected note keeps its state when renamed; a different new file at the old path is not opted in", async () => {
    const {plugin,views:[a,b],vault,workspace,writes} = await setup();
    a.button.click();
    const old = a.file.path;
    a.file.path = "renamed.md";
    vault.emit("rename",a.file,old);
    b.file = new TFile(old);
    workspace.emit("file-open",b.file);
    assert.equal(a.active,true);
    assert.equal(b.active,false);
    await plugin.writes;
    assert.deepEqual(writes.at(-1).files,["renamed.md"]);
    vault.emit("delete",a.file);
    assert.equal(a.active,false);
    assert.equal(a.button.attrs["aria-pressed"],"false");
    assert.equal(plugin.files.size,0);
});
test("Commands and tooltips stay in English in a non-English vault and never appear on the page", async () => {
    const {plugin,views:[a]} = await setup({locale:"ru-RU",initial:{title:"Ignore me"}});
    assert.equal(plugin.command.name,"Toggle newspaper for this note");
    assert.equal(a.button.title,"Show as newspaper");
    assert.ok(!a.previewMode.containerEl.contains(a.button));
    const unchanged = checkNote(a);
    a.button.click();
    assert.equal(a.button.title,"Remove newspaper layout");
    unchanged();
});
test("Generated CSS content is limited to decoration and contains no captions, words, numbers, or attributes", () => {
    const css = fs.readFileSync(path.join(path.dirname(pluginFile),"styles.css"),"utf8").replace(/\/\*[\s\S]*?\*\//g,"");
    for (const [,value] of css.matchAll(/(?:^|[;{])\s*content\s*:\s*([^;}]+)/gim)) {
        const literal = value.replace(/\s*!important\s*$/i,"").trim();
        if (["none","normal","initial","unset"].includes(literal)) continue;
        assert.match(literal,/^(?:"[^"]*"|'[^']*')$/,"CSS inserts dynamic text: " + literal);
        assert.doesNotMatch(literal,/[\p{L}\p{N}]/u,"CSS inserts words or numbers: " + literal);
    }
});
test("A late loaded file refreshes its typography without interrupting editing", async () => {
    const file = new TFile("a.md","");
    file.stat.size = 17;
    const view = new MarkdownView(file,"source");
    const {workspace} = await setup({views:[view],initial:{files:["a.md"]}});
    assert.equal(view.mode,"source");
    assert.equal(view.calls.length,0);
    file.content = "Loaded note text.";
    workspace.emit("layout-change");
    await Promise.resolve();
    assert.equal(view.mode,"source");
    assert.equal(view.previewMode.containerEl.classes.has("np-short"),true);
    assert.equal(view.calls.length,0);
    view.mode = "source";
    workspace.emit("layout-change");
    await Promise.resolve();
    assert.equal(view.mode,"source");
    assert.equal(view.calls.length,0);
});
test("The toolbar has a single toggle and holding Shift never triggers a different action",async () => {
    const {plugin,views:[a,b]}=await setup();
    a.button.click();
    assert.equal(a.active,true);
    assert.equal(a.containerEl.querySelectorAll(".view-action").length,1);
    a.button.click({shiftKey:true});
    assert.equal(a.active,false);
    assert.equal(b.active,false);
    assert.equal(plugin.files.size,0);
});
test("A mixed image paragraph and a single emphasis inside prose are never classified as standalone figures or captions",async () => {
    const a=new MarkdownView(new TFile("a.md","a word in *italics* and an image"),"preview");
    const p=a.page.appendChild(new ElementStub("el-p")).appendChild(new ElementStub());
    p.childNodes=[{},{}];
    p.firstElementChild=new ElementStub("image-embed");
    const {plugin}=await setup({views:[a],initial:{files:["a.md"]}});
    const run=()=>plugin.attach(plugin.views.get(a));
    run();
    assert.equal(p.classes.has("np-figure"),false);
    p.childNodes=[{}];run();
    assert.equal(p.classes.has("np-figure"),true);
    p.firstElementChild=new ElementStub();
    p.firstElementChild.tagName="EM";
    run();
    assert.equal(p.classes.has("np-italic"),true);
    p.childNodes.push({});run();
    assert.equal(p.classes.has("np-italic"),false);
});
function heading(heading,level,line) {
    return {heading,level,position:{start:{line}}};
}
function assertBodySequence(fonts) {
    for (const [i,font] of fonts.entries()) {
        assert.ok(Number.isInteger(font) && font >= 0 && font <= 4,"invalid body typeface at section "+i);
        if (i > 0) assert.notEqual(font,fonts[i-1],"neighboring sections repeat body typeface at "+i);
        if (i >= 2) {
            const triple=fonts.slice(i-2,i+1);
            assert.ok(triple.some(n=>n<3) && triple.some(n=>n>=3),
                "expected both serif (0–2) and sans serif (3–4) from "+(i-2)+" through "+i+", got "+triple.join(", "));
        }
    }
}
function assertPlan(raw,headings) {
    assert.ok(Array.isArray(raw));
    assert.equal(raw.length,headings.length,"expect one style per heading, no extra section before it");
    const plan = plain(raw);
    assertBodySequence(plan.map(item=>item.body));
    for (const [index,s] of plan.entries()) {
        assert.equal(s.line,headings[index].position.start.line);
        for (const axis of ["type","density","layout"]) {
            assert.ok(Number.isInteger(s[axis]) && s[axis]>=0 && s[axis]<=2,"invalid "+axis+" at section "+index);
        }
        if (index>0) assert.notEqual(s.type,plan[index-1].type,"adjacent sections use the same type at "+index);
    }
    return plan;
}
function styleKeys(plan) { return plan.map(({type,density,layout,body})=>[type,density,layout,body]); }
test("The section plan adds no introduction for a note with no headings or prose above the first heading", async () => {
    const {sectionPlan} = await setup({views:[]});
    assert.deepEqual(assertPlan(sectionPlan([]),[]),[]);
    for (const line of [0,1,7,56]) {
        const input = [heading("Note",2,line)];
        assertPlan(sectionPlan(input),input);
    }
});
test("A mixed hierarchy keeps source order, valid style indices, and distinct neighboring typefaces",async () => {
    const {sectionPlan} = await setup({views:[]});
    const headings = [
        heading("Evening",1,0),heading("Witnesses",2,4),heading("Mail carrier",3,6),
        heading("Key",6,9),heading("Footprints",2,12),heading("Morning",1,19),
        heading("Boathouse",4,20),heading("Report No. 2",5,26)
    ];
    const before = structuredClone(headings);
    const plan = assertPlan(sectionPlan(headings),headings);
    assert.deepEqual(headings,before,"metadata cache objects must be left intact");
    assert.deepEqual(plain(sectionPlan(structuredClone(before))),plan);
});
test("Repeated identical heading text at the same or different levels does not merge sections or repeat adjacent typefaces",async () => {
    const {sectionPlan} = await setup({views:[]});
    for (const mixed of [false,true]) {
        const headings = Array.from({length:60},(_,i) => heading("Witnesses",mixed ? i%6+1 : 2,3*i+1));
        const first = assertPlan(sectionPlan(headings),headings);
        assert.deepEqual(plain(sectionPlan(structuredClone(headings))),first);
    }
});
test("Reflowing body text only moves source line numbers and preserves all section choices, even across a reload",async () => {
    const file = new TFile("a.md","## Plan\n\nText.\n\n### Train\n\nPlatform.\n\n## Plan");
    file.headings = [heading("Plan",2,0),heading("Train",3,4),heading("Plan",2,8)];
    const {sectionPlan,metadataCache,plugin,writes} = await setup({views:[new MarkdownView(file,"preview")]});
    const getHeadings = () => metadataCache.getFileCache(file).headings;
    const before = assertPlan(sectionPlan(getHeadings()),getHeadings());
    plugin.command.checkCallback(false);
    file.content = "Beginning.\n\n## Plan\n\nNew\ntext.\n\n### Train\n\nPlatform.\n\nThe train is late.\n\n## Plan";
    file.headings = [heading("Plan",2,2),heading("Train",3,7),heading("Plan",2,13)];
    metadataCache.emit("changed",file,file.content,metadataCache.getFileCache(file));
    const after = assertPlan(sectionPlan(getHeadings()),getHeadings());
    assert.deepEqual(styleKeys(after),styleKeys(before));
    await plugin.writes;
    plugin.onunload();
    const next = await setup({views:[new MarkdownView(file,"preview")],initial:writes.at(-1)});
    assert.deepEqual(plain(next.sectionPlan(getHeadings())),after);
});

// Exercise the real DOM assignment and the registered Markdown postprocessor,
// with source lines as Obsidian supplies them even when only a few blocks remain.
function renderedBlock(parent,tag,text) {
    const block=parent.appendChild(new ElementStub("el-"+tag));
    const el=block.appendChild(new ElementStub());
    block.firstElementChild = el;
    el.tagName=tag.toUpperCase();
    el.textContent=text;
    if (/^h[1-6]$/.test(tag)) el.dataset.heading=text;
    return block;
}
function bindLocation(plugin,target,file,line) {
    const ctx = {
        sourcePath:file.path, reads:0, line,
        getSectionInfo(el) {
            assert.equal(el,target,"source lookup used a different rendered element");
            this.reads++;
            return {lineStart:this.line,lineEnd:this.line,text:file.content};
        }
    };
    for (const processor of plugin.processors) processor(target,ctx);
    return ctx;
}
function checkBlock(block,item) {
    if (!item) {
        for(const key of ["npType","npDensity","npLayout","npBody","npCup","npTear"]) assert.equal(Object.hasOwn(block.dataset,key),false);
        return;
    }
    assert.equal(block.dataset.npType,String(item.type));
    assert.equal(block.dataset.npDensity,String(item.density));
    assert.equal(block.dataset.npLayout,String(item.layout));
    assert.match(block.dataset.npBody,/^[0-4]$/);
    assert.equal(block.dataset.npBody,String(item.body));
}
test("Virtualized note starts inside the second of several same-named sections, then recycles the paragraph as introductory text",async () => {
    const file=new TFile("a.md","Prologue\n\n## Location\n\nStation\n\n## Location\n\nHarbor\n\n## Location\n\nBridge");
    file.headings = [heading("Location",2,2),heading("Location",2,6),heading("Location",2,10)];
    const view=new MarkdownView(file,"preview");
    const {plugin,sectionPlan}=await setup({views:[view],initial:{files:[file.path]}});
    const plan=sectionPlan(file.headings);
    const para=renderedBlock(view.page,"p","Harbor");
    const next=renderedBlock(view.page,"h2","Location");
    const tail=renderedBlock(view.page,"p","Bridge");
    const location=bindLocation(plugin,para,file,8);
    const headingCtx=bindLocation(plugin,next.firstElementChild,file,10);
    const unchanged=checkNote(view);
    view.previewMode.containerEl.watcher.refresh();
    assert.ok(location.reads>0 && headingCtx.reads>0);
    checkBlock(para,plan[1]);
    checkBlock(next,plan[2]);
    checkBlock(tail,plan[2]);
    unchanged();
    next.remove(); tail.remove();
    location.line=0;
    para.firstElementChild.textContent="Prologue";
    plugin.styleSections(view.page,plugin.views.get(view));
    checkBlock(para,null);
    location.line=4;
    para.firstElementChild.textContent="Station";
    view.previewMode.containerEl.watcher.refresh();
    checkBlock(para,plan[0]);
    view.button.click();
    checkBlock(para,null);
});
test("Folding a parent with nested duplicate headings never restyles later sections, including after expansion",async () => {
    const file=new TFile("b.md","## Address\n\n### Clue\n\nSheet of paper\n\n### Clue\n\nKey\n\n## Address\n\nCourtyard");
    file.headings=[heading("Address",2,0),heading("Clue",3,2),heading("Clue",3,6),heading("Address",2,10)];
    const view=new MarkdownView(file,"preview");
    const {plugin,sectionPlan}=await setup({views:[view]});
    const blocks=[["h2","Address"],["h3","Clue"],["p","Sheet of paper"],["h3","Clue"],["p","Key"],["h2","Address"],["p","Courtyard"]]
        .map(([tag,text],i)=>{
            const block=renderedBlock(view.page,tag,text);
            bindLocation(plugin,block,file,i*2);
            return block;
        });
    const plan=sectionPlan(file.headings);
    const checkAll=()=>[0,1,1,2,2,3,3].forEach((section,i)=>checkBlock(blocks[i],plan[section]));
    view.button.click();
    checkAll();
    blocks[0].classList.add("is-collapsed");
    for (const b of blocks.slice(1,5)) b.remove();
    view.previewMode.containerEl.watcher.refresh();
    checkBlock(blocks[0],plan[0]);
    checkBlock(blocks[5],plan[3]);
    checkBlock(blocks[6],plan[3]);
    blocks[0].classList.remove("is-collapsed");
    for (const b of blocks.slice(1)) view.page.appendChild(b);
    view.previewMode.containerEl.watcher.refresh();
    checkAll();
    plugin.onunload();
    for (const b of blocks) checkBlock(b,null);
});
test("Before indexing, only top-level headings define sections, then a foreign postprocessor context cannot override the local cached section",async () => {
    const file=new TFile("c.md","Introduction\n\n# Lights\n\n![[Other note]]\n\nStreetlight\n\n# Lights\n\nShadow");
    const view=new MarkdownView(file,"preview");
    const intro=renderedBlock(view.page,"p","Introduction");
    const first=renderedBlock(view.page,"h1","Lights");
    const embed=renderedBlock(view.page,"p","");
    const nested=renderedBlock(embed.firstElementChild,"h2","Embedded heading");
    const prose=renderedBlock(view.page,"p","Streetlight");
    const second=renderedBlock(view.page,"h1","Lights");
    const tail=renderedBlock(view.page,"p","Shadow");
    const unchanged=checkNote(view);
    const {plugin,sectionPlan,metadataCache}=await setup({views:[view]});
    const foreign=bindLocation(plugin,prose,new TFile("Other note.md"),10);
    const headings=[heading("Lights",1,2),heading("Lights",1,8)];
    const plan=sectionPlan(headings);
    const check=()=>{
        checkBlock(intro,null);
        checkBlock(first,plan[0]); checkBlock(embed,plan[0]); checkBlock(nested,null);
        checkBlock(prose,plan[0]); checkBlock(second,plan[1]); checkBlock(tail,plan[1]);
        assert.equal(foreign.reads,0);
        unchanged();
    };
    view.button.click();
    check();
    file.headings=headings;
    metadataCache.emit("changed",file,file.content,metadataCache.getFileCache(file));
    check();
    view.button.click();
    for (const block of view.page.children) checkBlock(block,null);
    unchanged();
});

function clippingStyle(block,allowPlain=false) {
    const values=["npType","npLayout","npDensity","npBody"].map(key=>block.dataset[key]);
    if (allowPlain && values.every(value=>value === undefined)) return null;
    for (const [i,value] of values.entries()) {
        assert.match(value,i===3 ? /^[0-4]$/ : /^[012]$/,"missing or invalid "+["type","layout","density","body"][i]+" on "+block.firstElementChild.textContent);
    }
    return values;
}
function assertNewClipping(before,after) {
    const next=clippingStyle(after);
    const previous=clippingStyle(before,true);
    if (previous) for (const [i,v] of next.entries()) {
        assert.notEqual(v,previous[i],"horizontal rule did not change "+["type","layout","density","body"][i]);
    }
}
async function renderClippings(parts,mode) {
    const source=parts.map(([tag,text])=>tag==="hr" ? "---" : tag==="h2" ? "## "+text : text);
    const file=new TFile("dispatch.md",source.join("\n\n"));
    if (mode!=="DOM only") {
        file.headings=parts.flatMap(([tag,text],i)=>tag==="h2" ? [heading(text,2,i*2)] : []);
        let offset=0;
        file.sections=parts.map(([tag],i)=>{
            const line=i*2;
            const start={line,offset};
            offset+=source[i].length;
            const end={line,offset};
            offset+=2;
            return tag==="hr"
                ? {type:"thematicBreak",position:{start:{line}}}
                : {type:tag==="h2" ? "heading" : "paragraph",position:{start,end}};
        });
    }
    const view=new MarkdownView(file,"preview");
    const {plugin,metadataCache}=await setup({views:[view]});
    if (mode==="DOM only") metadataCache.getFileCache=()=>null;
    const blocks=parts.map(([tag,text],index)=>{
        const block=renderedBlock(view.page,tag,text ?? "");
        if (mode==="source lines") bindLocation(plugin,block,file,index*2);
        return block;
    });
    const unchanged=checkNote(view);
    view.button.click();
    return {view,blocks,unchanged,refresh:()=>view.previewMode.containerEl.watcher.refresh()};
}
for (const mode of ["source lines","cached pane","DOM only"]) {
    test(mode + ": each top-level horizontal rule starts a new clipping even without any headings",async () => {
        const {view,blocks,unchanged,refresh}=await renderClippings([
            ["p","Before the first ferry."],["hr"],["p","Harbor."],["p","Wave."],["hr"],
            ["p","Station."],["p","Clock."],["hr"],["p","Alley."],["p","Footsteps."]
        ],mode);
        const first=blocks[0];
        const check=()=>{
            assertNewClipping(first,blocks[2]);
            assertNewClipping(blocks[3],blocks[5]);
            assertNewClipping(blocks[6],blocks[8]);
            assertBodySequence([2,5,8].map(i=>Number(blocks[i].dataset.npBody)));
            for (const i of [2,5,8]) assert.deepEqual(clippingStyle(blocks[i]),clippingStyle(blocks[i+1]));
        };
        check();
        const styles=[2,5,8].map(i=>clippingStyle(blocks[i]));
        if (mode==="source lines") {
            for (const b of blocks.slice(0,8)) b.remove();
            refresh();
            assert.deepEqual(clippingStyle(blocks[8]),styles[2]);
            assert.deepEqual(clippingStyle(blocks[9]),styles[2]);
            for (const block of blocks) view.page.appendChild(block);
        }
        refresh();
        check();
        assert.deepEqual([2,5,8].map(i=>clippingStyle(blocks[i])),styles);
        unchanged();
        view.button.click();
        for (const block of blocks) checkBlock(block,null);
        unchanged();
    });
    test(mode + ": a heading immediately after a horizontal rule and its paragraphs form a single distinct clipping",async () => {
        const {view,blocks,unchanged,refresh}=await renderClippings([
            ["h2","Statements"],["p","Caretaker."],["hr"],["h2","Statements"],["p","Neighbor."],
            ["p","Cross-check."],["hr"],["h2","Statements"],["p","Cashier."]
        ],mode);
        const check=()=>{
            assertNewClipping(blocks[1],blocks[3]);
            assertNewClipping(blocks[5],blocks[7]);
            assertBodySequence([1,4,8].map(i=>Number(blocks[i].dataset.npBody)));
            for (const [h,p] of [[0,1],[3,4],[3,5],[7,8]]) {
                assert.deepEqual(clippingStyle(blocks[h]),clippingStyle(blocks[p]));
            }
        };
        check();
        const before=[0,3,7].map(i=>clippingStyle(blocks[i]));
        if (mode==="source lines") {
            blocks[3].classList.add("is-collapsed");
            for (const block of blocks.slice(4,7)) block.remove();
            refresh();
            assert.deepEqual(clippingStyle(blocks[3]),before[1]);
            assert.deepEqual(clippingStyle(blocks[7]),before[2]);
            assert.deepEqual(clippingStyle(blocks[8]),before[2]);
            blocks[3].classList.remove("is-collapsed");
            for (const block of blocks.slice(4)) view.page.appendChild(block);
        }
        refresh();
        check();
        assert.deepEqual([0,3,7].map(i=>clippingStyle(blocks[i])),before);
        unchanged();
    });
}
test("A heading elsewhere in the note never suppresses a plain-text clipping between two rules, or the following heading",async () => {
    for (const mode of ["source lines","cached pane","DOM only"]) {
        const {blocks,unchanged,refresh}=await renderClippings([
            ["h2","Post office"],["p","Letter."],["hr"],["p","First postmark."],
            ["p","Second postmark."],["hr"],["h2","Train"],["p","Platform."]
        ],mode);
        const verify=()=>{
            assert.deepEqual(clippingStyle(blocks[0]),clippingStyle(blocks[1]));
            assertNewClipping(blocks[1],blocks[3]);
            assert.deepEqual(clippingStyle(blocks[3]),clippingStyle(blocks[4]));
            assertNewClipping(blocks[4],blocks[6]);
            assert.deepEqual(clippingStyle(blocks[6]),clippingStyle(blocks[7]));
            assertBodySequence([1,3,7].map(i=>Number(blocks[i].dataset.npBody)));
            unchanged();
        };
        verify();
        refresh();
        verify();
    }
});
test("Body font choices cover all five faces, and sliding windows of three contain serif and sans serif even with nested headings",async () => {
    const {sectionPlan}=await setup({views:[]});
    const headings=Array.from({length:200},(_,i)=>heading("Report No. "+(i+1),[1,2,2,3,4,2,3,3][i%8],i*4));
    const plan=assertPlan(sectionPlan(headings),headings);
    assert.deepEqual([...new Set(plan.map(s=>s.body))].sort(),[0,1,2,3,4]);
});
test("A section keeps one body face for all its blocks through a prose edit, a reload, and a fresh opt-in",async () => {
    const parts=[["h2","Harbor"],["p","Letter."],["blockquote","At dawn."],["h2","Train"],["p","Ticket."],["ul","Platform."],["h2","Courtyard"],["p","Window."],["p","Shadow."]];
    const file=new TFile("morning.md",parts.map(([tag,text])=>({h2:"## ",blockquote:"> ",ul:"- "}[tag] ?? "")+text).join("\n\n"));
    file.headings=[heading("Harbor",2,0),heading("Train",2,6),heading("Courtyard",2,12)];
    const view=new MarkdownView(file,"preview");
    const blocks=parts.map(([tag,text])=>renderedBlock(view.page,tag,text));
    const {plugin,sectionPlan,metadataCache,writes}=await setup({views:[view]});
    const contexts=blocks.map((b,i)=>bindLocation(plugin,b,file,2*i));
    const expected=assertPlan(sectionPlan(file.headings),file.headings);
    const check=()=>{
        blocks.forEach((b,i)=>checkBlock(b,expected[Math.floor(i/3)]));
        assertBodySequence([1,4,7].map(i=>Number(blocks[i].dataset.npBody)));
    };
    view.button.click();
    check();
    file.content=file.content.replace("Letter.","A letter turned up.\nNo return address.");
    blocks[1].firstElementChild.textContent="A letter turned up.\nNo return address.";
    file.headings=[heading("Harbor",2,0),heading("Train",2,7),heading("Courtyard",2,13)];
    for (const ctx of contexts.slice(2)) ctx.line++;
    metadataCache.emit("changed",file,file.content,metadataCache.getFileCache(file));
    check();
    await plugin.writes;
    plugin.onunload();
    blocks.forEach(b=>checkBlock(b,null));
    const again=await setup({views:[view],initial:writes.at(-1)});
    check();
    view.button.click();
    blocks.forEach(b=>checkBlock(b,null));
    view.button.click();
    check();
    again.plugin.onunload();
    blocks.forEach(b=>checkBlock(b,null));
});

function verifyWear({cup,tear}) {
    const labels=[null,"l1","l2","r1","r2"];
    assert.ok(labels.includes(cup),"unknown cup mark "+cup);
    assert.ok(labels.includes(tear),"unknown tear "+tear);
    if (cup && tear) assert.notEqual(cup[0],tear[0],"both effects occupy the same edge");
}
function noWear(node) {
    for (const key of ["npCup","npTear"]) {
        assert.equal(Object.hasOwn(node.dataset,key),false,"unexpected "+key+" on "+node.className);
    }
}
test("Cup rings and torn edges occur infrequently and never share the same side of one clipping", async t => {
    const {paperWear}=await setup({views:[]});
    const count=5000;
    let cups=0,tears=0;
    for (let i=0;i<count;i++) {
        const wear=paperWear("Evening notes.md",i);
        verifyWear(wear);
        if (wear.cup) cups++;
        if (wear.tear) tears++;
    }
    t.diagnostic("Observed "+cups+" cup rings and "+tears+" torn edges across "+count+" clippings");
    assert.ok(Math.abs(cups/count-1/6)<=0.05,"cup rate outside tolerance: "+cups/count);
    assert.ok(Math.abs(tears/count-1/5)<=0.05,"tear rate outside tolerance: "+tears/count);
});
test("A clipping retains the same wear when visited out of order or after a fresh plugin load",async () => {
    const first=await setup({views:[]});
    const seed="Waterfront/Case No. 17.md";
    const expected=Array.from({length:150},(_,i)=>plain(first.paperWear(seed,i)));
    first.plugin.onunload();
    const next=await setup({views:[]});
    for (let i=expected.length-1;i>=0;i--) {
        next.paperWear("Another case.md",i);
        assert.deepEqual(plain(next.paperWear(seed,i)),expected[i]);
    }
});
test("Wear decorates clipping boundaries only, never contributes text, and clears from the header and rules on disable",async () => {
    const parts=[["p","Log entry."]];
    for (let i=1;i<=80;i++) parts.push(["hr"],["p","Note "+i+"."],["p","Dusk fell."]);
    const {view,blocks,unchanged,refresh}=await renderClippings(parts,"source lines");
    const edges=[view.header,...blocks.filter(b=>b.classes.has("el-hr"))];
    const inspect=()=>{
        unchanged();
        for (const node of allNodes(view.previewMode.containerEl)) {
            if (!edges.includes(node)) noWear(node);
        }
        const effects=edges.map(el=>({cup:el.dataset.npCup ?? null,tear:el.dataset.npTear ?? null}));
        effects.forEach(verifyWear);
        assert.ok(effects.some(w=>w.cup),"no cup rings on any boundaries");
        assert.ok(effects.some(w=>w.tear),"no torn edges on any boundaries");
        return effects;
    };
    const before=inspect();
    refresh();
    assert.deepEqual(inspect(),before);
    // Cover cleanup on a first sheet even if its own deterministic draw was blank.
    for (const el of [view.header,edges[1]]) {
        el.dataset.npCup="l1";
        el.dataset.npTear="r2";
    }
    view.button.click();
    assert.equal(view.active,false);
    for (const node of allNodes(view.previewMode.containerEl)) noWear(node);
    unchanged();
    view.button.click();
    assert.deepEqual(inspect(),before);
    view.button.click();
    for (const node of allNodes(view.previewMode.containerEl)) noWear(node);
    unchanged();
});
test("List-only documents keep the heading's font, ink and size across edits, nested folds and reloading",async()=>{
    const parts=[["h2","Harbor"],["ul","First"],["ol","Second"],["h3","Ticket office"],["ul","Key"],["ol","Cashier"],["h2","Harbor"],["ul","Morning"],["ol","Letter"]];
    const file=new TFile("checks.md",parts.map(([tag,text])=>({h2:"## ",h3:"### ",ul:"- ",ol:"1. "}[tag])+text).join("\n\n"));
    file.headings=parts.flatMap(([tag,text],i)=>tag.startsWith("h")?[heading(text,Number(tag[1]),i*2)]:[]);
    const view=new MarkdownView(file,"preview");
    const blocks=parts.map(([tag,text])=>renderedBlock(view.page,tag,text));
    const {plugin,metadataCache,sectionPlan}=await setup({views:[view],initial:{files:[file.path]}});
    blocks.forEach((b,i)=>bindLocation(plugin,b,file,2*i));
    const plan=sectionPlan(file.headings);
    const check=indices=>indices.forEach(i=>{
        const item=plan[Math.floor(i/3)];
        checkBlock(blocks[i],item);
        assert.equal(blocks[i].dataset.npPrint,String(item.print));
    });
    const all=[...blocks.keys()];
    assert.notEqual(plan[0].print,plan[1].print);
    assert.notEqual(plan[1].print,plan[2].print);
    check(all);
    file.content=file.content.replace("Cashier","The cashier handed over the key");
    metadataCache.emit("changed",file,file.content,metadataCache.getFileCache(file));
    check(all);
    blocks.slice(1,6).forEach(b=>b.remove());
    const refresh=()=>view.previewMode.containerEl.watcher.refresh();
    refresh();check([0,6,7,8]);
    blocks.slice(1).forEach(b=>view.page.appendChild(b));
    refresh();check(all);
    view.button.click();
    blocks.forEach(b=>assert.equal(b.dataset.npPrint,undefined));
    view.button.click();check(all);
    plugin.onunload();
    await setup({views:[view],initial:{files:[file.path]}});
    check(all);
});
test("A list has no typewriter or fixed sans face of its own",()=>{
    const style=fs.readFileSync(path.join(path.dirname(pluginFile),"styles.css"),"utf8").replace(/\/\*[\s\S]*?\*\//g,"");
    const targets=[...style.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([,s])=>/\.el-(?:ul|ol)\b/.test(s)&&!/::marker/.test(s));
    assert.ok(targets.some(([,s,css])=>s.includes(":is(ul,ol)")&&css.includes("font-family:var(--np-section-font")));
    for(const [,s,css] of targets) assert.doesNotMatch(css,/font(?:-family)?\s*:[^;]*(?:typewriter|Courier|monospace|Roboto Condensed)/i,s);
});
