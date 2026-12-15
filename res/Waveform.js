"use strict";

function statistics(w)
{
    let min = Infinity,max = -Infinity,sum = 0,squares = 0;
    for (const v of w.voltage)
    {
        min = Math.min(min,v);
        max = Math.max(max,v);
        sum += v;
        squares += v*v;
    }
    return {min,max,mean:sum/w.voltage.length,rms:Math.sqrt(squares/w.voltage.length),vpp:max-min};
}

function waveformCSV(w)
{
    return "time_s,voltage_v,raw_byte\n"+Array.from(w.time,(t,i) => [t,w.voltage[i],w.raw?.[i] ?? ""].join(",")).join("\n")+"\n";
}

function WaveformView(canvas,info)
{
    this.canvas = canvas;
    this.info = info;
    this.wave = null;
    this.zoom = 1;
    this.verticalZoom = 1;
    this.center = .5;
    this.cursor = null;
    this.observer = new ResizeObserver(() => this.draw());
    this.observer.observe(canvas);
    canvas.addEventListener("pointermove",e =>
    {
        const r = canvas.getBoundingClientRect();
        this.cursor = (e.clientX-r.left)/r.width;
        this.draw();
    });
    canvas.addEventListener("pointerleave",() =>
    {
        this.cursor = null;
        this.draw();
    });

    this.setWave = function(w)
    {
        this.wave = w;
        this.zoom = 1;
        this.verticalZoom = 1;
        this.center = .5;
        this.draw();
    };

    this.setView = function(zoom,center,verticalZoom = this.verticalZoom)
    {
        this.zoom = zoom;
        this.center = center;
        this.verticalZoom = verticalZoom;
        this.draw();
    };

    this.draw = function()
    {
        const c = this.canvas,r = c.getBoundingClientRect(),dpr = window.devicePixelRatio || 1,W = Math.max(1,r.width),H = Math.max(1,r.height);
        c.width = Math.round(W*dpr);
        c.height = Math.round(H*dpr);
        const g = c.getContext("2d");
        g.scale(dpr,dpr);
        g.fillStyle = "#0b141a";
        g.fillRect(0,0,W,H);
        const left = 78,right = W-18,top = 18,bottom = H-40;
        if (right <= left || bottom <= top)
        {
            return;
        }
        const w = this.wave;
        if (!w)
        {
            g.fillStyle = "#a9bac8";
            g.font = "14px system-ui";
            g.fillText("Capture a waveform to begin",left,top+24);
            return;
        }
        const n = w.time.length,span = Math.max(1,Math.min(n-1,Math.round((n-1)/this.zoom))),start = Math.max(0,Math.min(n-1-span,Math.round(this.center*(n-1)-span/2))),end = Math.min(n-1,start+span);
        const s = statistics(w),pad = Math.max((s.max-s.min)*.12,(w.voltageResolution || 0.000001)*4),middle = (s.min+s.max)/2,half = ((s.max-s.min)/2+pad)/this.verticalZoom,lo = middle-half,hi = middle+half;
        const x = i => left+(i-start)/Math.max(1,end-start)*(right-left),y = v => bottom-(v-lo)/(hi-lo)*(bottom-top);
        g.font = "11px ui-monospace, monospace";
        g.textBaseline = "middle";
        for (let i = 0;i <= 8;i++)
        {
            const yy = top+i*(bottom-top)/8;
            g.strokeStyle = "#304352";
            g.beginPath();
            g.moveTo(left,yy);
            g.lineTo(right,yy);
            g.stroke();
            g.fillStyle = "#a9bac8";
            g.fillText((hi-i*(hi-lo)/8).toPrecision(4)+" V",4,yy);
        }
        for (let i = 0;i <= 10;i++)
        {
            const xx = left+i*(right-left)/10;
            g.strokeStyle = "#304352";
            g.beginPath();
            g.moveTo(xx,top);
            g.lineTo(xx,bottom);
            g.stroke();
            if (i%2 === 0)
            {
                g.fillStyle = "#a9bac8";
                g.textAlign = "center";
                g.fillText((1000*(w.time[start]+i*(w.time[end]-w.time[start])/10)).toPrecision(4),xx,bottom+16);
                g.textAlign = "left";
            }
        }
        g.fillStyle = "#a9bac8";
        g.textAlign = "center";
        g.fillText("Time (ms)",(left+right)/2,H-9);
        g.textAlign = "left";
        g.save();
        g.beginPath();
        g.rect(left,top,right-left,bottom-top);
        g.clip();
        if (lo <= 0 && hi >= 0)
        {
            g.strokeStyle = "#788d9b";
            g.setLineDash([4,4]);
            g.beginPath();
            g.moveTo(left,y(0));
            g.lineTo(right,y(0));
            g.stroke();
            g.setLineDash([]);
        }
        g.strokeStyle = w.channel === 2 ? "#74ccff":"#f5d365";
        g.lineWidth = 1.5;
        g.beginPath();
        for (let i = start;i <= end;i++)
        {
            if (i === start)
            {
                g.moveTo(x(i),y(w.voltage[i]));
            }
            else
            {
                g.lineTo(x(i),y(w.voltage[i]));
            }
        }
        g.stroke();
        if (this.cursor !== null && this.cursor*W >= left && this.cursor*W <= right)
        {
            const i = Math.min(end,Math.max(start,Math.round(start+(this.cursor*W-left)/(right-left)*(end-start))));
            g.strokeStyle = "#e6edf3";
            g.beginPath();
            g.moveTo(x(i),top);
            g.lineTo(x(i),bottom);
            g.stroke();
            this.info.textContent = "Cursor: "+(w.time[i]*1000).toPrecision(6)+" ms | "+w.voltage[i].toPrecision(6)+" V | sample "+i;
        }
        else
        {
            this.info.textContent = "Move pointer over trace to inspect a sample.";
        }
        g.restore();
    };
}
