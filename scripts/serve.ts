import { resolve, sep } from 'node:path';
const root = resolve(import.meta.dir, '../dist');
const port = Number(process.env.PORT || 4175);
const types: Record<string,string> = {js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',html:'text/html; charset=utf-8',svg:'image/svg+xml',json:'application/json',webmanifest:'application/manifest+json'};
const server = Bun.serve({port, hostname:'0.0.0.0', async fetch(request) {
  let name: string;
  try { name=decodeURIComponent(new URL(request.url).pathname); } catch { return new Response('Bad path',{status:400}); }
  const path=resolve(root,'.'+(name==='/'?'/index.html':name));
  if (!path.startsWith(root+sep)) return new Response('Not found',{status:404});
  if (request.method!=='GET' && request.method!=='HEAD') return new Response('Method not allowed',{status:405});
  const file=Bun.file(path);
  if (!await file.exists()) return new Response('Not found',{status:404});
  const ext=path.slice(path.lastIndexOf('.')+1);
  return new Response(request.method==='HEAD'?null:file,{headers:{'Content-Type':types[ext]||file.type,'Cache-Control':ext==='html'||name==='/sw.js'?'no-cache':'public, max-age=3600','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'}});
}});
console.log(`FieldPulse ready at http://localhost:${server.port}`);
