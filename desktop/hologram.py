"""Isolated 3D holographic UI for JARVIS."""
from __future__ import annotations
import json, logging, threading, random, math, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
LOGGER=logging.getLogger(__name__)
_HTML = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>JARVIS 3D Hologram</title><style>\n*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:radial-gradient(ellipse at 50% 43%,#041525 0%,#030b16 48%,#020409 100%);color:#dff8ff;font-family:Segoe UI,Arial}canvas{position:absolute;inset:0;width:100%;height:100%}.hud{position:absolute;bottom:7%;left:0;right:0;text-align:center;text-shadow:0 0 14px #00e5ff;pointer-events:none}.brand{font-size:10px;letter-spacing:.4em;color:#00bde8}.state{font-size:18px;letter-spacing:.24em;margin-top:10px}.msg{font-size:13px;color:#8ddff5;margin-top:8px}.corner{position:absolute;top:20px;left:22px;font-size:10px;letter-spacing:.2em;color:#65cdeb}</style></head><body><canvas id="c"></canvas><div class="corner">● JARVIS / HOLOGRAPHIC CORE</div><div class="hud"><div class="brand">PERSONAL INTELLIGENCE SYSTEM</div><div id="s" class="state">STANDBY</div><div id="m" class="msg">Aguardando comando</div></div><script>\n"use strict";\nconst c=document.getElementById("c"),ctx=c.getContext("2d",{alpha:false}),s=document.getElementById("s"),m=document.getElementById("m");\nlet st={state:"standby",message:"Aguardando comando",updated_at:0},w=0,h=0,dpr=1;\nfunction size(){dpr=Math.min(window.devicePixelRatio||1,1.5);w=window.innerWidth;h=window.innerHeight;c.width=Math.floor(w*dpr);c.height=Math.floor(h*dpr);ctx.setTransform(dpr,0,0,dpr,0,0)}window.addEventListener("resize",size);size();\nconst particles=Array.from({length:1700},()=>({a:Math.random()*Math.PI*2,r:.24+Math.random()*.66,y:(Math.random()-.5)*.62,z:(Math.random()-.5)*.7,size:.45+Math.random()*1.8,phase:Math.random()*6.28,orbit:.2+Math.random()*.8}));\nfunction frame(ms){const t=ms/1000,cx=w/2,cy=h*.43,R=Math.min(w,h)*.36,mode=st.state;\nconst speed=mode==="processing"?1.5:mode==="executing"?1.9:mode==="speaking"?1.25:mode==="listening"?1.4:.36;\nconst glow=mode==="standby"?.45:1;\nctx.clearRect(0,0,w,h);\nconst bg=ctx.createRadialGradient(cx,cy,2,cx,cy,R*1.65);bg.addColorStop(0,"rgba(0,229,255,.12)");bg.addColorStop(1,"rgba(0,0,0,0)");ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);\nctx.save();ctx.globalCompositeOperation="lighter";\nfor(let j=0;j<9;j++){const rot=t*speed*(j%2?-.16:.13)+j*.42;ctx.beginPath();ctx.ellipse(cx,cy,R*(.47+j*.073),R*(.47+j*.073)*(.16+(j%4)*.075),rot,0,Math.PI*2);ctx.strokeStyle="rgba(0,229,255,"+((.12+j*.018)*glow)+")";ctx.lineWidth=j%3===0?1.8:1;ctx.shadowBlur=14;ctx.shadowColor="#00cfff";ctx.stroke()}\nfor(const p of particles){const a=p.a+t*speed*p.orbit*.12,xx=Math.cos(a)*p.r,zz=Math.sin(a)*p.r,tilt=.48;const yy=p.y*Math.cos(tilt)-zz*Math.sin(tilt),z=p.y*Math.sin(tilt)+zz*Math.cos(tilt),pers=3.8/(3.8+z);const px=cx+xx*R*pers,py=cy+yy*R*pers;const pulse=.35+.65*(.5+.5*Math.sin(t*2+p.phase));ctx.beginPath();ctx.fillStyle="rgba(255,"+Math.floor(150+pulse*95)+","+Math.floor(22+pulse*45)+","+((.2+pulse*.65)*glow)+")";ctx.shadowBlur=8;ctx.shadowColor="#00cfff";ctx.arc(px,py,p.size*pers,0,Math.PI*2);ctx.fill()}\nconst core=ctx.createRadialGradient(cx,cy,1,cx,cy,R*.34);core.addColorStop(0,"rgba(225,250,255,.92)");core.addColorStop(.13,"rgba(0,180,255,.58)");core.addColorStop(1,"rgba(0,120,255,0)");ctx.fillStyle=core;ctx.beginPath();ctx.arc(cx,cy,R*.34*(1+.025*Math.sin(t*3)),0,Math.PI*2);ctx.fill();\nctx.restore();requestAnimationFrame(frame)}\nrequestAnimationFrame(frame);\nasync function poll(){try{const r=await fetch("/api/state",{cache:"no-store"});if(r.ok){const v=await r.json();if(v.updated_at!==st.updated_at){st=v;s.textContent=({standby:"STANDBY",listening:"OUVINDO",processing:"PROCESSANDO",executing:"EXECUTANDO",speaking:"RESPONDENDO",success:"CONCLUÍDO",error:"ATENÇÃO"})[v.state]||"JARVIS";m.textContent=v.message||""}}}catch(e){}setTimeout(poll,180)}poll();\n</script></body></html>'
class HologramController:
    AUTO_HIDE_SECONDS = {
        "standby": 5.0,
        "listening": 10.0,
        "success": 1.5,
        "error": 3.0,
    }

    def __init__(self, enabled: bool=True) -> None:
        self.enabled=enabled
        self.lock=threading.Lock()
        self.state={"state":"standby","message":"","visible":False,"updated_at":0}
        self.auto_hide_deadline_ns: int | None = None
        self.server=None
        self.thread=None
        self.ui_thread=None
        self.ui_ready=threading.Event()
    def start(self) -> None:
        if not self.enabled: return
        owner=self
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path=="/api/state":
                    body=json.dumps(owner.snapshot(),ensure_ascii=False).encode("utf-8")
                    ctype="application/json; charset=utf-8"
                elif self.path in ("/","/index.html"):
                    body=_HTML.encode("utf-8"); ctype="text/html; charset=utf-8"
                else:
                    self.send_error(404); return
                self.send_response(200); self.send_header("Content-Type",ctype)
                self.send_header("Cache-Control","no-store"); self.send_header("Content-Length",str(len(body)))
                self.end_headers(); self.wfile.write(body)
            def log_message(self,*args): pass
        try:
            self.server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
            self.server.daemon_threads=True
            self.thread=threading.Thread(target=self.server.serve_forever,name="jarvis-hologram-http",daemon=True)
            self.thread.start()
            self.ui_thread=threading.Thread(target=self._run_overlay,name="jarvis-transparent-overlay",daemon=True)
            self.ui_thread.start()
            LOGGER.info("Holograma transparente iniciado como overlay desktop (sem janela de navegador).")
        except Exception:
            LOGGER.exception("Falha ao iniciar holograma; assistente seguirá normalmente.")
            self.stop()
    def _run_overlay(self) -> None:
        """Render a small, transparent, click-through hologram beside desktop content."""
        try:
            import tkinter as tk
            import ctypes
            root = tk.Tk()
            root.title("JARVIS Hologram Overlay")
            root.overrideredirect(True)
            root.configure(bg="#010101")
            root.wm_attributes("-topmost", True)
            root.wm_attributes("-alpha", 1.0)
            size = 190
            sw, sh = root.winfo_screenwidth(), root.winfo_screenheight()
            # Small floating assistant, above the taskbar and aligned to the right edge.
            root.geometry(f"{size}x{size}+{max(0, sw-size-24)}+{max(0, sh-size-86)}")
            canvas = tk.Canvas(
                root, width=size, height=size, bg="#010101",
                highlightthickness=0, bd=0, relief="flat",
            )
            canvas.pack()
            root.update_idletasks()
            # Apply a real Win32 color-key layered window. Tk's background color is
            # used as the transparent key; all drawn gold pixels remain visible.
            try:
                user32 = ctypes.windll.user32
                child_hwnd = root.winfo_id()
                # Tk widgets have a client HWND and a separate native WM frame.
                # Layering only the client HWND leaves the outer frame opaque black.
                try:
                    hwnd = int(str(root.wm_frame()), 0)
                except (ValueError, TypeError, tk.TclError):
                    hwnd = user32.GetParent(child_hwnd) or child_hwnd
                GWL_EXSTYLE = -20
                WS_EX_TRANSPARENT = 0x00000020  # mouse clicks pass through
                WS_EX_TOOLWINDOW = 0x00000080    # no taskbar button / Alt+Tab entry
                WS_EX_LAYERED = 0x00080000
                WS_EX_NOACTIVATE = 0x08000000
                LWA_COLORKEY = 0x00000001
                SWP_NOSIZE = 0x0001
                SWP_NOMOVE = 0x0002
                SWP_NOACTIVATE = 0x0010
                SWP_FRAMECHANGED = 0x0020
                HWND_TOPMOST = -1
                transparent_rgb = 0x00010101

                current_style = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
                target_style = (
                    current_style
                    | WS_EX_TRANSPARENT
                    | WS_EX_TOOLWINDOW
                    | WS_EX_LAYERED
                    | WS_EX_NOACTIVATE
                )
                user32.SetWindowLongW(hwnd, GWL_EXSTYLE, target_style)
                if not user32.SetLayeredWindowAttributes(
                    hwnd, transparent_rgb, 0, LWA_COLORKEY
                ):
                    raise ctypes.WinError(ctypes.get_last_error())
                user32.SetWindowPos(
                    hwnd, HWND_TOPMOST, 0, 0, 0, 0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                )
                LOGGER.info(
                    "Overlay Win32 transparente configurado: frame=%s child=%s style=0x%08X size=%d",
                    hwnd, child_hwnd, target_style, size,
                )
            except Exception:
                LOGGER.exception("Falha ao aplicar transparência Win32 no overlay.")

            rng = random.Random(27)
            particles = [(rng.uniform(0, math.tau), rng.uniform(25, 78), rng.uniform(-0.7, 0.7), rng.uniform(1.2, 2.4)) for _ in range(240)]
            phase = 0.0
            last_state = None
            last_visible = False
            standby_since = 0.0

            def animate():
                nonlocal phase, last_state, last_visible, standby_since
                try:
                    # Auto-hide de segurança independente do timer do renderer.
                    if self._auto_hide_due():
                        self.hide()
                    snap = self.snapshot()
                    state = snap.get("state", "standby")
                    visible = bool(snap.get("visible", False))

                    # Auto-hide após 5s de inatividade em standby
                    now = time.time()
                    if state == "standby":
                        if standby_since == 0.0:
                            standby_since = now
                        elif (now - standby_since) > 5.0:
                            visible = False
                    else:
                        standby_since = 0.0
                        visible = True

                    if not visible:
                        if root.winfo_viewable():
                            root.withdraw()
                            LOGGER.info("Overlay desktop ocultado (standby/inatividade).")
                        last_visible = False
                        root.after(100, animate)
                        return
                    if not root.winfo_viewable():
                        root.deiconify()
                        root.wm_attributes("-topmost", True)
                        root.lift()
                        root.update_idletasks()
                    if not last_visible:
                        LOGGER.info("Overlay desktop solicitado para exibição: state=%s viewable=%s", state, root.winfo_viewable())
                        last_visible = True

                    if state != last_state:
                        LOGGER.info("Estado visual do holograma: %s", state)
                        last_state = state
                    phase += 0.035 if state == "standby" else 0.095
                    canvas.delete("all")
                    cx = cy = size / 2

                    # Paleta Cinematográfica Âmbar / Ouro
                    gold_core = "#eafaff"
                    gold_glow = "#00e5ff"
                    gold_ring = "#087ca8"
                    if state == "error":
                        gold_core, gold_glow, gold_ring = "#ff9999", "#ff4444", "#aa2222"

                    # 1. Ondas de Áudio Dinâmicas (em LISTENING e SPEAKING)
                    if state in ("listening", "speaking"):
                        pulse_speed = 3.5 if state == "speaking" else 2.0
                        for wave_idx in range(3):
                            wave_r = 30 + ((phase * pulse_speed * 12 + wave_idx * 22) % 55)
                            canvas.create_oval(
                                cx - wave_r, cy - wave_r, cx + wave_r, cy + wave_r,
                                outline=gold_glow, width=1
                            )

                    # 2. Anéis Orbitais Elípticos com Inclinação 3D
                    for idx in range(4):
                        angle = phase * (1 if idx % 2 == 0 else -0.7) + idx * 0.78
                        rx = 38 + idx * 11
                        ry = rx * (0.30 + (idx % 3) * 0.08)
                        pts = []
                        for n in range(65):
                            a = math.tau * n / 64
                            x = cx + math.cos(a) * rx * math.cos(angle) - math.sin(a) * ry * math.sin(angle)
                            y = cy + math.cos(a) * rx * math.sin(angle) + math.sin(a) * ry * math.cos(angle)
                            pts.extend((x, y))
                        canvas.create_line(*pts, fill=gold_ring, width=1, smooth=True)

                    # 3. Nuvem de Partículas 3D com Perspectiva
                    for a, r, yoff, rad in particles:
                        aa = a + phase * (0.35 + (r / 90))
                        x = cx + math.cos(aa) * r
                        y = cy + math.sin(aa) * r * 0.65 + yoff * 16
                        canvas.create_oval(x - rad, y - rad, x + rad, y + rad, fill=gold_glow, outline="")

                    # 4. Núcleo Pulsante Luminous Core
                    pulse = math.sin(phase * 2.5) * 2.2
                    core_r = 10 + pulse
                    canvas.create_oval(cx - core_r * 1.5, cy - core_r * 1.5, cx + core_r * 1.5, cy + core_r * 1.5, fill="#063b57", outline="")
                    canvas.create_oval(cx - core_r, cy - core_r, cx + core_r, cy + core_r, fill=gold_glow, outline=gold_core, width=1)
                    canvas.create_oval(cx - 3, cy - 3, cx + 3, cy + 3, fill="#ffffff", outline="")

                    # 5. Rótulo de Estado
                    label = {
                        "standby": "JARVIS",
                        "listening": "OUVINDO...",
                        "processing": "PROCESSANDO...",
                        "executing": "EXECUTANDO",
                        "speaking": "FALANDO...",
                        "success": "CONCLUÍDO",
                        "error": "ATENÇÃO"
                    }.get(state, "JARVIS")
                    canvas.create_text(cx, size - 16, text=label, fill="#67ddff", font=("Segoe UI", 8, "bold"))
                    root.after(40, animate)
                except tk.TclError:
                    return
                except Exception:
                    LOGGER.exception("Falha no frame do overlay; animação será retomada.")
                    root.after(250,animate)
            # The overlay starts fully hidden. Only a confirmed wake-word event
            # can make HologramController.set_state() set visible=True.
            root.withdraw()
            self.ui_ready.set()
            LOGGER.info("Loop gráfico Tkinter do holograma iniciado.")
            animate()
            root.mainloop()
        except Exception:
            LOGGER.exception("Não foi possível criar o overlay transparente do JARVIS.")
            self.ui_ready.set()

    def snapshot(self):
        with self.lock:
            return dict(self.state)

    def _auto_hide_due(self, now_ns: int | None = None) -> bool:
        """Return whether the current visible state reached its auto-hide deadline."""
        current_time_ns = time.monotonic_ns() if now_ns is None else int(now_ns)
        with self.lock:
            deadline_ns = self.auto_hide_deadline_ns
        return deadline_ns is not None and current_time_ns >= deadline_ns

    def set_state(self, state: str, message: str = "") -> None:
        """Show the overlay and publish a state after wake-word confirmation."""
        if not self.enabled:
            return
        allowed = {"standby", "listening", "processing", "executing", "speaking", "success", "error"}
        if state not in allowed:
            LOGGER.warning("Estado holográfico inválido ignorado: %s", state)
            return
        import time
        with self.lock:
            self.state = {
                "state": state,
                "message": str(message)[:160],
                "visible": True,
                "updated_at": time.time_ns(),
            }
            timeout_seconds = self.AUTO_HIDE_SECONDS.get(state)
            self.auto_hide_deadline_ns = (
                time.monotonic_ns() + int(timeout_seconds * 1_000_000_000)
                if timeout_seconds is not None
                else None
            )
        LOGGER.info("Solicitação de exibição do holograma: state=%s", state)

    def hide(self) -> None:
        """Hide the overlay after the current interaction has finished."""
        if not self.enabled:
            return
        import time
        with self.lock:
            self.state = {
                "state": "standby",
                "message": "",
                "visible": False,
                "updated_at": time.time_ns(),
            }
            self.auto_hide_deadline_ns = None
        LOGGER.info("Solicitação para ocultar o holograma.")
    def stop(self):
        if self.server:
            self.server.shutdown();self.server.server_close();self.server=None
