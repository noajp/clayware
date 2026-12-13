import { type AppSource, type AppState, parseAppSource } from './model';
const json = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');
const escapeText = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The host document's design variables, at the values showing now. The
 *  frame and a one-file export take the same reading, so neither carries
 *  a second copy of the palette. */
export function documentTheme(): Record<string, string> {
  const styles = getComputedStyle(window.document.documentElement);
  const theme: Record<string, string> = {};
  // Include referenced tokens too: custom property values can contain var().
  for (let index = 0; index < styles.length; index++) {
    const name = styles.item(index);
    if (name.startsWith('--')) theme[name] = styles.getPropertyValue(name);
  }
  return theme;
}
// connect-src stops fetch and WebSocket, but a peer connection's ICE traffic
// (STUN / TURN) is outside it, so an app could still send data out over
// WebRTC. CSP's `webrtc 'block'` is not in every browser, so the constructors
// are also taken away, unconfigurably, at the head of the one script the
// document runs (app HTML may not carry scripts), before the app's code; with
// no child frames allowed there is no fresh window to fetch them back from.
const NO_WEBRTC = `(()=>{for(const k of ['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','RTCSessionDescription','RTCIceCandidate','RTCRtpSender','RTCRtpReceiver','RTCRtpTransceiver']){try{Object.defineProperty(window,k,{value:undefined,writable:false,configurable:false});}catch{}}})();`;

export function appDocument(source: AppSource, state: AppState, context: { objectId: string; objectName: string; viewer?: { id: string; name: string; role: string } | null; screen?: string | null }, channel: string, theme: Record<string, string>, libraryCode: string[] = []) {
  const app = parseAppSource(source);
  const bootstrap = `
const channel=${json(channel)};
const send=(type,payload={})=>parent.postMessage({channel,type,...payload},'*');
const pending=new Map(); let sequence=0;
const requestRead=type=>()=>new Promise((resolve,reject)=>{
 const id=++sequence;
 const timer=setTimeout(()=>{pending.delete(id);reject(new Error('The data request timed out. Retry.'));},45000);
 pending.set(id,{resolve,reject,timer});send(type,{id});
});
const requestContext=requestRead('read-context');
const watchers=[];const screenWatchers=[];
const clayware={readContext:requestContext,readSpace:requestRead('read-space'),context:${json(context)},state:${json(state)},save(value){
  return new Promise((resolve,reject)=>{
    const id=++sequence;
    const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Save timed out. Check your connection.'));},20000);
    // The host answers with the state everyone now has, which may carry other people's changes.
    pending.set(id,{resolve:merged=>{clayware.state=merged===undefined?value:merged;resolve();},reject,timer});
    // The state this save started from goes with it: the host sends only what changed since then.
    send('save',{id,value,base:clayware.state});
  });
},onChange(fn){if(typeof fn==='function')watchers.push(fn);},screen:null,onScreen(fn){if(typeof fn==='function')screenWatchers.push(fn);}};
clayware.screen=clayware.context.screen??null;
// Apps saved earlier call the runtime by its earlier name.
const alcon=clayware;
window.addEventListener('message',event=>{
  if(event.source!==parent||event.data?.channel!==channel||event.data?.type!=='state')return;
  clayware.state=event.data.value;
  for(const fn of watchers){try{fn(clayware.state);}catch(error){send('error',{message:String(error?.message||error)});}}
});
window.addEventListener('message',event=>{
  if(event.source!==parent||event.data?.channel!==channel||!['saved','context'].includes(event.data?.type))return;
  const p=pending.get(event.data.id);if(!p)return;pending.delete(event.data.id);clearTimeout(p.timer);
  if(event.data.error)p.reject(new Error(event.data.error));else p.resolve(event.data.value);
});
window.addEventListener('message',event=>{
  if(event.source!==parent||event.data?.channel!==channel||event.data?.type!=='screen')return;
  clayware.screen=event.data.value??null;clayware.context.screen=clayware.screen;
  for(const fn of screenWatchers){try{fn(clayware.screen);}catch(error){send('error',{message:String(error?.message||error)});}}
  if(typeof __claywareMeasure==='function')__claywareMeasure();
});
window.addEventListener('error',event=>send('error',{message:event.message}));
window.addEventListener('unhandledrejection',event=>send('error',{message:String(event.reason?.message||event.reason)}));
document.addEventListener('submit',event=>event.preventDefault());
document.addEventListener('click',event=>{if(event.target.closest?.('a'))event.preventDefault();},true);
let started=false;
window.addEventListener('message',event=>{
 if(event.source!==parent||event.data?.channel!==channel||!['start','theme'].includes(event.data?.type))return;
 for(const [key,value] of Object.entries(event.data.theme||{})){
  if(/^--[a-zA-Z0-9_-]+$/.test(key)&&typeof value==='string')document.documentElement.style.setProperty(key,value);
 }
 if(event.data.type==='start')__claywareMeasure();
 if(event.data.type!=='start'||started)return;
 started=true;
 // The app's code runs in a function of its own: whatever names it declares cannot
 // replace the ones the host's code below relies on.
 const __claywareApp=async()=>{\n${app.js}\n};
 (async()=>{try{await __claywareApp();}catch(error){send('error',{message:String(error?.message||error)});return;}send('ready');__claywareMeasure();})();
});
// The host sizes the frame to the content, so the app never scrolls inside the board.
// Content is measured as the lowest edge of what the body holds, not the body
// itself: a body stretched to the frame (height:100%) would otherwise report
// the frame back and never shrink to its content.
const __claywareContentHeight=()=>{
 let bottom=0;
 for(const child of document.body.children){
  const box=child.getBoundingClientRect();
  if(box.height>0||box.width>0)bottom=Math.max(bottom,box.bottom+(window.scrollY||0)+(parseFloat(getComputedStyle(child).marginBottom)||0));
 }
 return Math.ceil(bottom+(parseFloat(getComputedStyle(document.body).paddingBottom)||0));
};
// A report sent before the host listens is lost, so the host's start asks again.
// The browser holds back resize callbacks while the frame is off screen, so the
// app's own start is measured too — its first render is otherwise reported only
// once someone scrolls to it.
let __claywareMeasure=()=>{};
if(typeof ResizeObserver==='function'&&document.body){
 let last=0;
 let lastViewport=window.innerHeight;
 let lastWidth=window.innerWidth;
 let lastContent=0;
 let sizedToFrame=false;
 let frameOffset=0;
 const report=()=>{
  let height=__claywareContentHeight();
  const viewport=window.innerHeight;
  // A width change reflows the content. Content sized to the frame keeps the
  // same distance from the frame's bottom at any width; content that only
  // lined up with a height change by chance does not, and is released.
  if(window.innerWidth!==lastWidth){
   lastWidth=window.innerWidth;
   if(sizedToFrame&&Math.abs((height-viewport)-frameOffset)>1)sizedToFrame=false;
  }
  // Content that grew by exactly as much as the frame just did is sized to the
  // frame (100vh), not to what it holds: asking for more would grow it forever.
  if(viewport!==lastViewport){
   if(lastContent&&viewport>lastViewport&&Math.abs((height-lastContent)-(viewport-lastViewport))<=1){sizedToFrame=true;frameOffset=height-viewport;}
   lastViewport=viewport;
  }
  lastContent=height;
  if(sizedToFrame)height=Math.min(height,viewport);
  if(Math.abs(height-last)>1){last=height;send('size',{height});}
 };
 __claywareMeasure=()=>{last=0;report();};
 // The frame itself resizing changes nothing inside it for ordinary content, so
 // no observer fires; reading it here keeps the comparison above against the
 // frame the content was actually laid out in.
 window.addEventListener('resize',report);
 const observer=new ResizeObserver(report);
 observer.observe(document.body);
 for(const child of document.body.children)observer.observe(child);
 // Top-level elements an app adds later are measured too.
 if(typeof MutationObserver==='function')new MutationObserver(()=>{for(const child of document.body.children)observer.observe(child);report();}).observe(document.body,{childList:true});
}
send('boot');`;
  // Sandboxed opaque origin, no credentials, external resources or child frames.
  // The host authorizes scoped Object reads; iframe code never receives credentials.
  const variables = Object.entries(theme).map(([key, value]) => `${key}:${value.replace(/[<>;{}]/g, '')}`).join(';');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeText(app.title)}</title><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; font-src 'none'; media-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; webrtc 'block'"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{${variables}}*{box-sizing:border-box}body{margin:0;padding:16px;font:14px system-ui;color:var(--foreground);background:var(--background)}input,button,select,textarea{font:inherit}button{cursor:pointer;color:inherit}input,textarea,select{max-width:100%}:focus-visible{outline:none;background:var(--muted)}${app.css.replace(/</g, '\\3c ')}
/* Host control geometry applies to saved apps as well as new generations. */
::selection{background:var(--selection-background,var(--accent-default));color:var(--selection-foreground,var(--primary-foreground))}
button,[role=tab]{box-sizing:border-box!important;border:1px solid var(--border)!important;border-radius:var(--control-action-radius,6px)!important;min-height:28px;padding:4px 10px;line-height:1.4;font-size:12px;font-weight:500}
[role=tab]{border-radius:var(--control-tab-radius,6px)!important}
button:hover,[role=tab]:hover{border-color:var(--border-strong,var(--border))!important}
[role=tab][aria-selected=true]{background:var(--muted);border-color:var(--border-strong,var(--border))!important;font-weight:600}
button:disabled{opacity:.5;cursor:default}
button:focus-visible,[role=tab]:focus-visible{background:var(--muted);border-color:var(--border-strong,var(--border))!important}
</style></head><body>${app.html}${libraryCode.map(code => `<script>${NO_WEBRTC}\n${code.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--')}\n</script>`).join('')}<script>${(NO_WEBRTC + bootstrap).replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
}

/** One static page as one HTML file. It is the same sandboxed document,
 *  with the host variables frozen at their current values and a start
 *  message from itself instead of a parent frame. There is no state or
 *  network to carry: the document's CSP still allows neither. */
export function standaloneAppDocument(source: AppSource, name: string, theme: Record<string, string>) {
  const channel = 'standalone';
  const document = appDocument(source, {}, { objectId: 'standalone', objectName: name, viewer: null, screen: null }, channel, theme);
  return document.replace('</body>', `<script>window.postMessage({channel:${json(channel)},type:'start',theme:{}},'*');</script></body>`);
}
