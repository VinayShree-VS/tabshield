// Manual test site for TabShield.
//   npm run test:site      then open  http://a.localhost:8787/
// a.localhost, b.localhost, c.localhost… all point to this computer but are
// different "sites" to Chrome, so you can test cross-site behaviour offline.
import http from 'node:http';

const PORT = Number(process.env.PORT) || 8787;
const url = (host, path = '/page') => `http://${host}.localhost:${PORT}${path}`;
const chain = url('b', `/hop?to=${encodeURIComponent(url('c', `/hop?to=${encodeURIComponent(url('d', '/page?landing'))}`))}`);

const home = () => `<!doctype html><meta charset="utf-8"><title>TabShield test site</title>
<style>body{font:15px system-ui;max-width:760px;margin:40px auto;padding:0 16px;line-height:1.5}
button,a.b{display:block;width:100%;text-align:left;margin:8px 0;padding:12px 14px;border:1px solid #ccd;border-radius:10px;background:#fff;font:inherit;cursor:pointer;color:inherit;text-decoration:none}
button:hover,a.b:hover{border-color:#0f6a83}small{color:#667}code{background:#eef;padding:1px 5px;border-radius:4px}</style>
<h1>TabShield — test site</h1>
<p>You are on <b>a.localhost</b>. Chrome's own pop-up blocker allows only one pop-up per click. To simulate an ad flood,
allow pop-ups for <code>a.localhost:${PORT}</code> (address bar → pop-up icon → Always allow), then use the buttons.</p>
<button onclick="for(let i=0;i<10;i++)window.open('${url('a')}?same='+i)">Open 10 tabs on the <b>same</b> site <small>(tab limit)</small></button>
<button onclick="for(let i=0;i<10;i++)window.open('${url('b')}?ad='+i)">Open 10 tabs on <b>another</b> site at once <small>(flood → restriction)</small></button>
<button onclick="window.open('${url('b')}?popup','_blank','width=480,height=360')">Open a cross-site <b>pop-up window</b> <small>(Balanced/Strict close it)</small></button>
<button onclick="window.open('${url('a')}?own-popup','_blank','width=480,height=360')">Open a same-site pop-up window <small>(Balanced allows, Strict closes)</small></button>
<button onclick="window.open('https://accounts.google.com/','_blank','width=480,height=600')">Open a sign-in window (accounts.google.com) <small>(allowed by default)</small></button>
<button onclick="window.open('${chain}')">Open a tab that bounces b → c → d <small>(redirect protection)</small></button>
<button onclick="var w=window.open('about:blank','_blank','width=400,height=300');setTimeout(()=>w&&(w.location='${url('e')}?late'),800)">Open blank pop-up that navigates later <small>(waits for real address)</small></button>
<a class="b" href="${url('c')}?link" target="_blank">A normal <code>target=_blank</code> link to another site <small>(try Ctrl+click, middle-click, Shift+click)</small></a>
<a class="b" href="${url('a')}?samelink" target="_blank">A same-site link in a new tab</a>
<p><small>Watch the toolbar badge, notifications and the Activity log.</small></p>`;

http
  .createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (u.pathname === '/hop') {
      res.end(`<!doctype html><title>redirecting…</title><p>redirecting…</p><script>setTimeout(()=>location.replace(${JSON.stringify(u.searchParams.get('to') || '/')}),300)</script>`);
    } else if (u.pathname === '/page') {
      res.end(`<!doctype html><meta charset="utf-8"><title>${req.headers.host}${u.search}</title><body style="font:16px system-ui;padding:40px"><h1>${req.headers.host}</h1><p>${u.search || ''}</p>`);
    } else {
      res.end(home());
    }
  })
  .listen(PORT, () => console.log(`Test site: ${url('a', '/')}  (Ctrl+C to stop)`));
