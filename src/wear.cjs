"use strict";

// Make an ink mask at build time. The paper remains transparent between
// the pigment deposits. A low frequency field controls the width of the
// dried rim and a higher frequency field breaks it into granular islands.
const z = require("node:zlib");
function coffee(N, chunk) {
    let seed=630126;
    const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
    const field=Float32Array.from({length:65536},()=>random()-.5);
    function noise(x,y) {
        const a=Math.floor(x),b=Math.floor(y);
        const t=x-a, u=y-b;
        const at=(i,j)=>field[((b+j)&255)*256+((a+i)&255)];
        return ((1-t)*at(0,0)+t*at(1,0))*(1-u)+((1-t)*at(0,1)+t*at(1,1))*u;
    }
    const w=432,h=432,buf=Buffer.alloc(h*(2*w+1));
    const clamp=n=>Math.min(1,Math.max(0,n));
    const bell=(delta,width)=>Math.exp(-((delta/width)**2));
    const drops=[[26,38,3.8,.34],[35,31,1.42,.37],[20,48,1.1,.30],[14,45,.8,.42],
        [30,39,2.1,.2],[43,24,.6,.35],[166,173,2.7,.32],[160,181,.86,.27],
        [100,187,1.38,.2],[53,178,1.85,.29],[63,180,.66,.23],[154,44,1,.25]];
    for(let j=0;j<h;j++) for(let i=0;i<w;i++){
        const x=i*200/w,y=j*200/h,dx=x-100.3,dy=(y-99.8)*1.018;
        const t=Math.atan2(dy,dx);
        const coarse=noise(x*.067,y*.067), flake=noise(x*.56,y*.56),grit=noise(x*1.63,y*1.63);
        const s=Math.hypot(dx,dy)-82.8+.41*Math.sin(5*t)+.47*Math.cos(3*t)+
            .29*Math.cos(14*t)+coarse*1.85+flake*1.39+grit*.75;
        const thick=clamp(.37+.38*Math.sin(2*t+.45)+.25*Math.cos(3*t-1.6)+.34*coarse);
        const flow=clamp(.68+.39*Math.sin(3*t-1)+.33*Math.cos(5*t)+.64*coarse+.07*Math.cos(34*t));
        const texture=clamp(.80+flake*.89+grit*.67+(random()-.52)*.44);
        const edge=bell(s-1.0,1.04+thick*.6)*.30+bell(s+2.6+thick*1.5,.9)*.14;
        const wash=bell(s+1.6,2.8+thick*3.2)*.24+bell(s+5,9)*.08*thick;
        let alpha=texture*(.11+.89*flow)*(wash+edge);
        alpha+=bell(s+1,4.7)*(.07+.12*thick)*clamp(.56+coarse+flake+grit);
        alpha+=bell(s-4.9,1)*.12*thick*texture*flow;
        if(s<0)alpha+=.031*thick*texture;
        if(Math.abs(s)<13 && random()<.034) alpha+=.14*texture*flow;
        for(const [px,py,r,amount] of drops) {
            if(Math.abs(px-x)>2*r+1||Math.abs(py-y)>2*r+1)continue;
            const d=(Math.hypot(px-x,py-y)+.52*grit+.62*flake)/r;
            alpha+=clamp((1.1-d)*4.1)*amount*(.54+.7*bell(d-.77,.24))*(.84+.3*flake);
        }
        const offset=j*(w*2+1)+i*2+1;
        buf[offset]=255;
        buf[offset+1]=Math.round(255*Math.min(.54,alpha));
    }
    return Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),
        chunk("IHDR",Buffer.concat([N(w),N(h),Buffer.from([8,4,0,0,0])])),
        chunk("IDAT",z.deflateSync(buf,{level:9})),chunk("IEND",Buffer.alloc(0))]);
}
module.exports=coffee;
