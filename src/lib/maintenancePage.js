// Keep the notice independent of app startup, session state and AI services.
export function maintenancePageHtml() {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><meta name="theme-color" content="#0B0B0B">
<title>System maintenance | DesaynClaw</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#0B0B0B;color:#F4F4F1;font:15px/1.6 Manrope,"Segoe UI",Arial,sans-serif;-webkit-font-smoothing:antialiased}
.page{min-height:100svh;max-width:1140px;padding:0 5%;margin:auto;display:flex;flex-direction:column}
header,footer,.status,.action,aside,.icon{display:flex;align-items:center}
header,footer{justify-content:space-between;gap:16px;padding:26px 0;font-size:13px;color:#929591}
header{border-bottom:1px solid #333}
header img{width:clamp(122px,25vw,166px);height:auto}
.status{gap:9px;line-height:1.3}
.status::before{content:"";width:7px;height:7px;border-radius:50%;background:#FFD700;flex:none}
main{margin:auto;width:min(100%,620px);padding:56px 0;text-align:center}
h1,p{margin:0}
h1{font-size:clamp(36px,6vw,64px);letter-spacing:-.055em;line-height:1.12;font-weight:650}
.intro{margin:20px auto 30px;max-width:475px;color:#929591;font-size:clamp(15px,2vw,17px)}
aside{margin:0 auto 28px;text-align:left;max-width:480px;gap:16px;border:2px solid #333;border-radius:14px;background:#111315;padding:18px 20px}
.icon{border-radius:10px;background:#1A1C1E;justify-content:center;flex:none;width:46px;height:46px}
aside p{font-size:13px;color:#929591}
strong{font-weight:600}
a{color:inherit;text-decoration:none}
.action{justify-content:center;gap:12px;background:#F4F4F1;border-radius:8px;color:#0B0B0B;font-size:14px;font-weight:600;min-height:46px;width:fit-content;margin:auto;padding:10px 24px}
.action:hover{opacity:.9}
a:focus-visible{outline:2px solid #FFD700;outline-offset:5px}
footer{border-top:1px solid #333}
nav{display:flex;gap:20px}
nav a:hover{text-decoration:underline}
@media(max-width:540px){header,footer{font-size:12px;padding:20px 0}footer{flex-direction:column}aside{padding:15px;gap:12px}.action{width:100%}main{padding:40px 0}.icon{width:36px;height:36px}}
</style></head>
<body><div class="page">
<header><img src="/new-logo/wordmark-logo.png" alt="DesaynClaw"><span class="status">System maintenance</span></header>
<main>
<h1>We’ll be back soon.</h1>
<p class="intro">The studio is temporarily offline. We’re restoring AI processing and improving how your design tools work. New generation requests are paused.</p>
<aside aria-label="Service update">
<div class="icon"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></div>
<div><strong>Check back at <time datetime="2026-12-30T13:00:00+08:00">1:00 PM</time></strong>
<p>December 30, 2026 · Philippine time (UTC+8)</p></div>
</aside>
<a href="/" class="action"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6"/></svg>Check availability</a>
</main>
<footer><span>Thank you for your patience.</span><nav aria-label="Legal"><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav></footer>
</div></body></html>`;
}
