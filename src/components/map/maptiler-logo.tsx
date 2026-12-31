'use client';

import type { IControl } from 'maplibre-gl';
import { useControl } from 'react-map-gl/maplibre';

class MapTilerLogoControl implements IControl {
  private container?: HTMLElement;

  onAdd() {
    const link = document.createElement('a');
    link.className = 'maplibregl-ctrl';
    link.href = 'https://www.maptiler.com';
    link.target = '_blank';
    link.rel = 'noopener';
    const logo = document.createElement('img');
    logo.src = 'https://api.maptiler.com/resources/logo.svg';
    logo.alt = 'MapTiler logo';
    logo.width = 67;
    logo.height = 20;
    link.append(logo);
    this.container = link;
    return link;
  }

  onRemove() {
    this.container?.remove();
  }
}

/**
 * MapTiler's free plan requires its linked logo besides the text credit. It
 * stacks above the credits, which can span the whole width on a phone.
 */
export function MapTilerLogo() {
  useControl(() => new MapTilerLogoControl(), { position: 'bottom-right' });
  return null;
}
