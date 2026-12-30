'use client';

import {
  type Map as MapLibreMap,
  type MapMouseEvent,
  Point,
  type PointLike,
} from 'maplibre-gl';
import { type IControl, useControl } from 'react-map-gl/maplibre';

import { MATCHED_PLACES_HIT_LAYER } from '~/lib/activity-places';
import { onSingleTap } from '~/lib/map-single-tap';

const styles = `
.boxdraw {
    background: rgba(56, 135, 190, 0.1);
    border: 2px solid #3887be;
    position: absolute;
    pointer-events: none;
    top: 0;
    left: 0;
    width: 0;
    height: 0;
}
`;

export function Selection({
  onSelection,
}: {
  onSelection: (ids: number[]) => void;
}) {
  useControl(
    () =>
      new SelectionControl({
        layers: ['routeLayerBG', 'routeLayerBGsel'],
        source: 'routeSource',
        selectionHandler: (sel: number[]) => {
          const ids = Array.from(new Set(sel));
          onSelection(ids);
        },
      }),
  );
  return null;
}

export class SelectionControl implements IControl {
  layers: string[];
  source: string;
  selectionHandler: (ids: number[]) => void;
  canvas?: HTMLElement;
  map?: MapLibreMap;
  start?: Point;
  current?: Point;
  box?: HTMLDivElement;
  rect?: DOMRect;
  suppressClickUntil = 0;
  stopTaps?: () => void;
  _container: HTMLElement;

  constructor({
    layers,
    source,
    selectionHandler,
  }: {
    layers: string[];
    source: string;
    selectionHandler: (ids: number[]) => void;
  }) {
    const styleSheet = document.createElement('style');
    styleSheet.innerText = styles;
    document.head.appendChild(styleSheet);

    this.layers = layers;
    this.source = source;
    this.selectionHandler = selectionHandler;
    this._container = document.createElement('div');
  }

  onChange() {
    return;
  }

  mousePos = (e: MapMouseEvent | MouseEvent) => {
    if (!this.rect || !this.canvas) return new Point(0, 0);
    const event = e instanceof MouseEvent ? e : e.originalEvent;
    return new Point(
      event.clientX - this.rect.left - this.canvas.clientLeft,
      event.clientY - this.rect.top - this.canvas.clientTop,
    );
  };

  click = (e: MapMouseEvent) => {
    if (!this.map) return;
    if (
      e.originalEvent.target instanceof Element &&
      e.originalEvent.target.closest('[data-map-photo], [data-map-place]')
    )
      return;
    if (
      this.map.getLayer(MATCHED_PLACES_HIT_LAYER) &&
      this.map.queryRenderedFeatures(e.point, {
        layers: [MATCHED_PLACES_HIT_LAYER],
      }).length
    )
      return;
    if (Date.now() < this.suppressClickUntil) return;
    if (e.originalEvent.shiftKey) return;

    const layers = this.getActiveSelectionLayers();
    if (layers.length === 0) return;

    const bbox: [PointLike, PointLike] = [
      [e.point.x - 5, e.point.y - 5],
      [e.point.x + 5, e.point.y + 5],
    ];
    const selectedFeatures = this.map.queryRenderedFeatures(bbox, {
      layers,
    });
    this.selectionHandler(
      selectedFeatures.map((feature) => feature.id as number),
    );
  };

  getActiveSelectionLayers = () => {
    const styleLayerIds = new Set(
      this.map?.getStyle().layers?.map((layer) => layer.id) ?? [],
    );
    return this.layers.filter((layer) => styleLayerIds.has(layer));
  };

  onAdd(map: MapLibreMap) {
    this.map = map;
    this.canvas = map.getCanvasContainer();
    this.rect = this.canvas.getBoundingClientRect();

    map.on('mousedown', this.mouseDown);
    this.stopTaps = onSingleTap(map, this.click);

    return this._container;
  }

  mouseDown = (e: MapMouseEvent) => {
    if (
      e.originalEvent.target instanceof Element &&
      e.originalEvent.target.closest('[data-map-photo], [data-map-place]')
    )
      return;
    if (!(e.originalEvent.shiftKey && e.originalEvent.button === 0)) return;

    this.map?.dragPan.disable();
    // The canvas may move with the panel layout after the add; measure now.
    this.rect = this.canvas?.getBoundingClientRect();
    this.map?.on('mousemove', this.onMouseMove);
    // MapLibre does not report a map mouseup reliably while a box drag is in
    // progress, and the button may be released outside the map.
    window.addEventListener('mouseup', this.onMouseUp, { once: true });
    this.start = this.mousePos(e);
  };

  onMouseMove = (e: MapMouseEvent) => {
    this.current = this.mousePos(e);

    if (!this.box) {
      this.box = document.createElement('div');
      this.box.classList.add('boxdraw');
      this.canvas?.appendChild(this.box);
    }

    const minX = Math.min(this.start!.x, this.current.x),
      maxX = Math.max(this.start!.x, this.current.x),
      minY = Math.min(this.start!.y, this.current.y),
      maxY = Math.max(this.start!.y, this.current.y);

    const pos = `translate(${minX}px, ${minY}px)`;
    this.box.style.transform = pos;
    this.box.style.width = maxX - minX + 'px';
    this.box.style.height = maxY - minY + 'px';
  };

  onMouseUp = (e: MouseEvent) => {
    this.finish([this.start!, this.mousePos(e)]);
    // Avoid the following click event from overriding the box selection.
    this.suppressClickUntil = Date.now() + 250;
  };

  finish = (bbox: [PointLike, PointLike]) => {
    // Remove these events now that finish has been called.
    this.map?.off('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);

    if (this.box?.parentNode) {
      this.box.parentNode.removeChild(this.box);
      this.box = undefined;
    }

    // If bbox exists. use this value as the argument for `queryRenderedFeatures`
    if (bbox) {
      const layers = this.getActiveSelectionLayers();
      if (layers.length === 0) {
        this.map?.dragPan.enable();
        return;
      }
      const selectedFeatures = this.map?.queryRenderedFeatures(bbox, {
        layers,
      });
      if (selectedFeatures)
        this.selectionHandler(
          selectedFeatures.map((feature) => feature.id as number),
        );
    }
    this.map?.dragPan.enable();
  };

  onRemove(map: MapLibreMap) {
    map.off('mousedown', this.mouseDown);
    this.stopTaps?.();
    this._container.parentNode?.removeChild(this._container);
  }
}
