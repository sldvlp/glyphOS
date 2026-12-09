// SPDX-License-Identifier: GPL-3.0-or-later
/** The Navigator's map in the app: where you are, where to, and the way (Leaflet, CARTO's dark tiles). */
import L from "leaflet";
import type { LonLat } from "../../runtime/src/nav.ts";

const GREEN = "#3dff6e";

export class NavMap {
  private map: L.Map | null = null;
  private route: L.Polyline | null = null;
  private target: L.CircleMarker | null = null;
  private me: L.CircleMarker | null = null;
  private readonly el: HTMLElement;

  constructor(el: HTMLElement) {
    this.el = el;
  }

  /** Once its box is on screen (Leaflet measures it). */
  show(): void {
    if (!this.map) {
      this.map = L.map(this.el, { zoomControl: false, attributionControl: true }).setView([45.4642, 9.19], 12);
      this.map.attributionControl.setPrefix(false);
      L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
        maxZoom: 19,
        subdomains: "abcd",
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/">CARTO</a>',
      }).addTo(this.map);
    }
    setTimeout(() => this.map?.invalidateSize(), 380); // after the sheet slid up
  }

  here(lat: number, lon: number): void {
    if (!this.map) return;
    if (!this.me) {
      this.me = L.circleMarker([lat, lon], { radius: 7, color: "#000", weight: 3, fillColor: GREEN, fillOpacity: 1 }).addTo(this.map);
      if (!this.route) this.map.setView([lat, lon], 14);
    } else {
      this.me.setLatLng([lat, lon]);
    }
  }

  to(at: LonLat | null): void {
    if (!this.map) return;
    this.target?.remove();
    this.target = at ? L.circleMarker([at[1], at[0]], { radius: 9, color: GREEN, weight: 3, fillColor: "#000", fillOpacity: 1 }).addTo(this.map) : null;
    if (at && !this.route) this.map.setView([at[1], at[0]], 14);
  }

  way(line: LonLat[]): void {
    if (!this.map) return;
    this.route?.remove();
    this.route = null;
    if (!line.length) return;
    const pts = line.map(([lon, lat]) => [lat, lon] as [number, number]);
    L.polyline(pts, { color: GREEN, weight: 10, opacity: 0.18 }).addTo(this.map);
    this.route = L.polyline(pts, { color: GREEN, weight: 4, opacity: 0.95 }).addTo(this.map);
    this.map.fitBounds(this.route.getBounds(), { padding: [28, 28] });
  }

  clear(): void {
    if (!this.map) return;
    this.map.eachLayer(l => { if (l instanceof L.Polyline) l.remove(); });
    this.route = null;
  }
}
