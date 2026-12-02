"use client";

// The real map (Leaflet), now alive: a scan light sweeps over it, pins drop in one after another, the search centre pulses like a radar,
// the search circle fades in, a route draws itself and a light then travels along it. Pins can be highlighted from the list next to the map
// (active / onPick), and the map flies to them. Loaded only in the browser through VMapCard / VLeadsCard.
// Tiles come from OUR server (/api/vmaps/tiles), so the map works on a VM / local network with no outside map host, key or billing.
import "leaflet/dist/leaflet.css";
import "./vmaps.css";
import L from "leaflet";
import { useEffect, useRef, useState } from "react";
import { LocateFixed, Maximize2, Minimize2 } from "lucide-react";
import { GRADE_COLOR, pinLabels } from "./vmap-util";

export { GRADE_COLOR, numberedIndex, pinLabels } from "./vmap-util";

export type VMapMarker = { name: string; lat: number; lon: number; note?: string; role?: "center" | "start" | "end"; grade?: "A" | "B" | "C" | "D" };
export type VMapSpec = {
  title: string;
  markers: VMapMarker[];
  route?: { coords: Array<[number, number]>; km: number; min: number; mode: string };
  /** search radius in metres: draws the circle around the "center" marker */
  radiusM?: number;
};

const TEAL = "#3FC9AE";
const GOLD = "#E7B24D";
const RED = "#F08A5E";
const GREEN = "#7FBF93";
const GREY = "#8E939C";
const calm = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function pin(label: string, color: string, delay: number, role: string): L.DivIcon {
  const el = document.createElement("div");
  el.className = `vm-pin ${role}`;
  el.style.setProperty("--c", color);
  el.style.setProperty("--d", `${delay}ms`);
  const t = document.createElement("span");
  t.textContent = label;
  el.appendChild(t);
  return L.divIcon({ html: el, className: "vm-pin-wrap", iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -16] });
}

function radar(): L.DivIcon {
  const el = document.createElement("div");
  el.className = "vm-radar";
  for (let i = 0; i < 3; i++) el.appendChild(document.createElement("i"));
  el.appendChild(document.createElement("b"));
  return L.divIcon({ html: el, className: "vm-pin-wrap", iconSize: [22, 22], iconAnchor: [11, 11], popupAnchor: [0, -12] });
}

function popup(m: VMapMarker): HTMLElement {
  const box = document.createElement("div");
  const b = document.createElement("b");
  b.textContent = m.name;
  box.appendChild(b);
  if (m.note) { box.appendChild(document.createElement("br")); box.appendChild(document.createTextNode(m.note)); }
  return box;
}

type Props = {
  spec: VMapSpec;
  /** index into spec.markers of the highlighted pin (the map flies to it) */
  active?: number | null;
  onPick?: (index: number) => void;
  height?: number;
};

export default function VMapView({ spec, active = null, onPick, height = 288 }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const pins = useRef<L.Marker[]>([]);
  const boundsRef = useRef<L.LatLngBounds | null>(null);
  const pick = useRef<Props["onPick"]>(onPick);
  pick.current = onPick;
  const [tall, setTall] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const still = calm();
    const touch = L.Browser.mobile;
    // on a phone one finger scrolls the chat; two fingers move / zoom the map
    const map = L.map(el, { scrollWheelZoom: false, dragging: !touch, zoomControl: true, attributionControl: true, worldCopyJump: true });
    mapRef.current = map;
    L.tileLayer("/api/vmaps/tiles/{z}/{x}/{y}", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(map);

    const timers: number[] = [];
    let raf = 0;
    const later = (fn: () => void, ms: number) => { timers.push(window.setTimeout(fn, ms)); };

    const pts: Array<[number, number]> = [];
    const route = spec.route && spec.route.coords.length > 1 ? spec.route : undefined;
    if (route) pts.push(...route.coords);
    spec.markers.forEach((m) => pts.push([m.lat, m.lon]));

    // 1) frame everything (no animation yet, so the route can be measured)
    let bounds: L.LatLngBounds | null = null;
    if (pts.length > 1) { bounds = L.latLngBounds(pts); map.fitBounds(bounds, { padding: [28, 28], maxZoom: 17, animate: false }); }
    else if (pts.length === 1) map.setView(pts[0], 15, { animate: false });
    else map.setView([20, 0], 2, { animate: false });
    boundsRef.current = bounds;

    // 2) the search circle around the centre
    const centre = spec.markers.find((m) => m.role === "center");
    if (centre && spec.radiusM) {
      L.circle([centre.lat, centre.lon], { radius: spec.radiusM, color: GOLD, weight: 1.5, dashArray: "6 6", fillColor: GOLD, fillOpacity: 0.05, className: "vm-circle", interactive: false }).addTo(map);
    }

    // 3) the route draws itself, then a light travels along it
    if (route) {
      L.polyline(route.coords, { color: "#0b0b0d", weight: 8, opacity: 0.35, interactive: false }).addTo(map);
      const line = L.polyline(route.coords, { color: TEAL, weight: 5, opacity: 0.95, lineCap: "round", lineJoin: "round", interactive: false }).addTo(map);
      const path = line.getElement() as SVGPathElement | null;
      if (!still && path && typeof path.getTotalLength === "function") {
        const len = path.getTotalLength();
        if (len > 0) {
          path.style.strokeDasharray = String(len);
          path.style.strokeDashoffset = String(len);
          void path.getBoundingClientRect();
          path.style.transition = "stroke-dashoffset 1.7s cubic-bezier(.4,0,.2,1) .3s";
          path.style.strokeDashoffset = "0";
          later(() => { path.style.strokeDasharray = ""; path.style.strokeDashoffset = ""; path.style.transition = ""; }, 2300);
        }
        later(() => {
          const dot = L.circleMarker(route.coords[0], { radius: 6, color: "#fff", weight: 2, fillColor: TEAL, fillOpacity: 1, className: "vm-dot", interactive: false }).addTo(map);
          const total = 7000, t0 = performance.now();
          const step = (now: number) => {
            const f = ((now - t0) % total) / total;
            const at = f * (route.coords.length - 1);
            const i = Math.min(route.coords.length - 2, Math.floor(at)), k = at - i;
            const a = route.coords[i], b = route.coords[i + 1];
            dot.setLatLng([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
            raf = requestAnimationFrame(step);
          };
          raf = requestAnimationFrame(step);
        }, 2300);
      }
    }

    // 4) the pins land one after another
    const labels = pinLabels(spec.markers);
    pins.current = spec.markers.map((m, i) => {
      const color = m.role === "start" ? GREEN : m.role === "end" ? RED : m.role === "center" ? GOLD : m.grade ? GRADE_COLOR[m.grade] : TEAL;
      const icon = m.role === "center" ? radar() : pin(labels[i], color, still ? 0 : Math.min(250 + i * 70, 1500), m.role ?? "stop");
      const mk = L.marker([m.lat, m.lon], { icon, title: m.name, riseOnHover: true }).addTo(map).bindPopup(popup(m));
      mk.on("click", () => pick.current?.(i));
      return mk;
    });

    // 5) a map of places (no route) flies in from far away
    if (!still && !route && bounds && pts.length > 1) {
      map.setZoom(Math.max(2, map.getZoom() - 3), { animate: false });
      later(() => map.flyToBounds(bounds as L.LatLngBounds, { padding: [28, 28], maxZoom: 17, duration: 1.4 }), 150);
    }

    // the card can appear while its container is still being laid out
    later(() => map.invalidateSize(), 150);
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      cancelAnimationFrame(raf);
      pins.current = [];
      mapRef.current = null;
      map.remove();
    };
  }, [spec]);

  // highlight a pin and fly to it
  useEffect(() => {
    const map = mapRef.current;
    pins.current.forEach((mk, i) => {
      mk.getElement()?.firstElementChild?.classList.toggle("active", i === active);
      mk.setZIndexOffset(i === active ? 1000 : 0);
    });
    if (map && active !== null && active >= 0 && pins.current[active]) {
      const mk = pins.current[active];
      map.flyTo(mk.getLatLng(), Math.max(map.getZoom(), 15), { duration: calm() ? 0 : 0.8 });
      mk.openPopup();
    }
  }, [active]);

  // bigger / smaller map
  useEffect(() => {
    const t = window.setTimeout(() => mapRef.current?.invalidateSize(), 380);
    return () => window.clearTimeout(t);
  }, [tall]);

  const recentre = () => {
    const map = mapRef.current, b = boundsRef.current;
    if (map && b) map.flyToBounds(b, { padding: [28, 28], maxZoom: 17, duration: calm() ? 0 : 0.9 });
  };

  return (
    <div className="vm-wrap" style={{ height: tall ? 460 : height, width: "100%", zIndex: 0 }}>
      <div ref={host} style={{ height: "100%", width: "100%", position: "relative", zIndex: 0 }} />
      <div className="vm-scan" key={spec.title + spec.markers.length} />
      <div className="vm-ctl">
        <button type="button" onClick={recentre} title="Show everything" aria-label="Show everything"><LocateFixed size={15} /></button>
        <button type="button" onClick={() => setTall((v) => !v)} title={tall ? "Smaller map" : "Bigger map"} aria-label={tall ? "Smaller map" : "Bigger map"}>
          {tall ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>
      </div>
    </div>
  );
}
