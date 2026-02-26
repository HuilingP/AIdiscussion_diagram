function activate(context) {
  const disposable = vscode.commands.registerCommand("thoughtPath.openPanel", () => {
    const panel = vscode.window.createWebviewPanel(
      "thoughtPathPanel",
      "Thought Path Visualizer",
      vscode.ViewColumn.Beside,
      { enableScripts: true }
    );

    panel.webview.html = getWebviewHtml();
  });

  context.subscriptions.push(disposable);
}

function deactivate() {}

function getWebviewHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; margin: 0; background: #0f172a; color: #e2e8f0; }
    .head { padding: 10px 12px; border-bottom: 1px solid #334155; font-size: 12px; color: #94a3b8; }
    .grid { display: grid; grid-template-columns: 1fr 260px; height: calc(100vh - 40px); }
    .left { padding: 8px; }
    .right { border-left: 1px solid #334155; padding: 10px; overflow: auto; }
    .card { background: #111827; border: 1px solid #334155; border-radius: 8px; padding: 8px; margin-top: 8px; font-size: 12px; }
    svg { width: 100%; height: 100%; }
  </style>
</head>
<body>
  <div class="head">每 3 秒从 http://localhost:4010/graph 拉取最新路径图</div>
  <div class="grid">
    <div class="left"><svg id="graph" viewBox="0 0 900 680"></svg></div>
    <div class="right">
      <div class="card" id="stats">加载中...</div>
      <div class="card" id="detail">点击节点查看详情</div>
    </div>
  </div>
  <script>
    const svg = document.getElementById("graph");
    const stats = document.getElementById("stats");
    const detail = document.getElementById("detail");

    function edgeColor(t){ if(t==="backtrack") return "#f97316"; if(t==="branch") return "#22c55e"; return "#60a5fa"; }
    function esc(s){ return String(s||"").replace(/[<>&]/g,m=>({"<":"&lt;",">":"&gt;","&":"&amp;"}[m])); }

    function draw(graph){
      svg.innerHTML="";
      const pos = new Map();
      const cols = Math.ceil(Math.sqrt(graph.nodes.length||1));
      graph.nodes.forEach((n,i)=>{ pos.set(n.nodeId,{x:80+(i%cols)*170,y:80+Math.floor(i/cols)*130}); });

      graph.edges.forEach((e)=>{
        const a=pos.get(e.fromNodeId), b=pos.get(e.toNodeId); if(!a||!b) return;
        const l=document.createElementNS("http://www.w3.org/2000/svg","line");
        l.setAttribute("x1",a.x); l.setAttribute("y1",a.y); l.setAttribute("x2",b.x); l.setAttribute("y2",b.y);
        l.setAttribute("stroke",edgeColor(e.edgeType)); l.setAttribute("stroke-width","3"); svg.appendChild(l);
      });

      graph.nodes.forEach((n)=>{
        const p=pos.get(n.nodeId); if(!p) return;
        const g=document.createElementNS("http://www.w3.org/2000/svg","g");
        const c=document.createElementNS("http://www.w3.org/2000/svg","circle");
        c.setAttribute("cx",p.x); c.setAttribute("cy",p.y); c.setAttribute("r","24");
        c.setAttribute("fill","#1d4ed8"); c.setAttribute("stroke","#93c5fd"); c.setAttribute("stroke-width","2");
        const t=document.createElementNS("http://www.w3.org/2000/svg","text");
        t.setAttribute("x",p.x); t.setAttribute("y",p.y+4); t.setAttribute("fill","#fff"); t.setAttribute("text-anchor","middle"); t.setAttribute("font-size","10");
        t.textContent=n.nodeId;
        g.appendChild(c); g.appendChild(t);
        g.style.cursor="pointer";
        g.addEventListener("click",()=>{ detail.innerHTML="<b>"+esc(n.nodeId)+"</b><br/>"+esc(n.title||"")+"<hr/>"+esc(n.summary?.question||"")+"<br/>"+esc(n.summary?.answer||""); });
        svg.appendChild(g);
      });

      stats.innerHTML="<b>节点:</b> "+graph.nodeCount+"<br/><b>边:</b> "+graph.edgeCount+"<br/><b>更新时间:</b> "+esc(graph.generatedAt);
    }

    async function refresh(){
      try{
        const res = await fetch("http://localhost:4010/graph");
        const data = await res.json();
        if(!data.ok) throw new Error(data.error || "fetch failed");
        draw(data.graph);
      }catch(err){
        stats.textContent = "拉取失败: " + err.message;
      }
    }
    refresh();
    setInterval(refresh, 3000);
  </script>
</body>
</html>`;
}

const vscode = require("vscode");
module.exports = { activate, deactivate };

