const fs = require('node:fs'), z = require('node:zlib');
const path = require('node:path');
const dir = path.resolve(__dirname, '..');
const read = f=>fs.readFileSync(path.resolve(__dirname, f));
function N(i){let b=Buffer.alloc(4);b.writeUInt32BE(i);return b}
function chunk(t, bytes) {
  let buf = Buffer.concat([Buffer.from(t), bytes]);
  return Buffer.concat([N(bytes.length), buf, N(z.crc32(buf))]);
}
let seed=902304;
function rng(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
function texture(){
    const w=198,h=217;
    let a=Buffer.alloc((w+1)*h);
    for(let i=0;i<h;i++){
        for(let x=0;x<w;x++){
            const density=rng();
            a[i*(w+1)+x+1]=density<.0028?100+Math.floor(rng()*95):Math.round(255-17*density*density);
        }
    }
    for(let i=0;i<380;i++) {
        const x=Math.floor(rng()*w),y=Math.floor(rng()*h),len=2+rng()*6,k=rng()*2-1;
        const ink=Math.floor(rng()*24)+2;
        for(let j=0;j<len;j++){
            const o=((y+Math.floor(k*j)+h)%h)*(w+1)+((x+j)%w)+1;
            a[o]=Math.max(0,a[o]-ink);
        }
    }
    return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.concat([N(w),N(h),Buffer.from([8,0,0,0,0])])),chunk('IDAT',z.deflateSync(a,{level:9})),chunk('IEND',Buffer.alloc(0))]);
}
const faces=[["NP Display","PlayfairDisplay",900],["NP Condensed","Oswald",700],["NP Caveat","Caveat","400 700"]].map(([family,f,w])=>{
    const license=read('../fonts/OFL-'+f+'.txt').toString().trim();
    return '/* '+license+' */\n@font-face { font-family: "'+family+'"; font-style: normal; font-weight: '+w+'; font-display: swap; src: url("data:font/ttf;base64,'+read('../fonts/'+f+'.ttf').toString('base64')+'") format("truetype"); }\n'
});
// Package the original WOFF2 subsets and their unicode ranges. No network
// requests, platform fonts or system installation needed at reading time.
function bodyFonts() {
    const dir = "../fonts/";
    const notices = ["PTSans", "RobotoCondensed"].map(name =>
        "/* "+read(dir+"OFL-"+name+".txt").toString().trim()+" */\n").join("");
    const css = read(dir+"subsets.css").toString()
      .replace(/font-family: '(PT Sans|Roboto Condensed)'/g,'font-family: "NP $1"');
    if ((css.match(/data:font\/woff2/g) || []).length !== 30 || /https?:|@import/.test(css))
      throw Error("Missing offline fonts");
    return notices+css;
}
function tornEdges() {
    const w=1024, h=32;
    function edge(top) {
        const points=[];
        let drift=0;
        for(let x=0;x<=w;x++) {
            drift=Math.min(2.4,Math.max(-2.4, drift*.985+(rng()-.5)*.8));
            const y=4.4+drift+(rng()-.5)*2.1+(rng()<.028?rng()*2.9:0);
            points.push(x+','+(top?y:h-y).toFixed(1));
        }
        return top ? points : points.reverse();
    }
    const outline=[...edge(true),...edge(false)].join(' ');
    return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polygon fill="white" points="${outline}"/></svg>`);
}
const text=read("paper.css").toString().replace("GRAIN",texture().toString("base64")).replace("CUTOUT",tornEdges().toString("base64"))
    .replace("CUPMASK",require("./wear.cjs")(N,chunk).toString("base64"))
    .replace("SIDEEDGE",read("torn-side.svg").toString("base64"));
const detail = ["patina.css","materials.css","ink.css","photos.css","editor.css","mobile.css"].map(file=>read(file).toString()).join("\n");
fs.writeFileSync(path.join(dir,'styles.css'), text+'\n'+detail+'\n'+faces.join('\n')+bodyFonts());
fs.copyFileSync(path.join(__dirname,'main.js'),path.join(dir,'main.js'));
