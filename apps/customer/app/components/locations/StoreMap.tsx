'use client'

import { useEffect, useCallback, useState, useMemo } from 'react'
import { APIProvider, Map, AdvancedMarker, InfoWindow, useMap } from '@vis.gl/react-google-maps'

export interface MappableStore {
  id:      string
  name:    string
  address: string
  suburb:  string
  lat:     number
  lng:     number
}

const DEFAULT_CENTER = { lat: 51.505, lng: -0.09 }
const DEFAULT_ZOOM   = 11
const FOCUS_ZOOM     = 14

const API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? ''

/* ── Pin SVG (brand orange, graphite dot) ── */
function PinSvg() {
  return (
    <svg width="28" height="38" viewBox="0 0 28 38" aria-hidden="true">
      <path
        d="M14 1C7 1 1.5 6.5 1.5 13.4 1.5 22.6 14 37 14 37s12.5-14.4 12.5-23.6C26.5 6.5 21 1 14 1Z"
        fill="var(--gw-orange, #FF6A1A)"
        stroke="#fff"
        strokeWidth="2"
      />
      <circle cx="14" cy="13.5" r="4.6" fill="var(--gw-graphite, #2A2E36)" />
    </svg>
  )
}

/* ── Map controller: fit bounds on mount, fly to selected store ── */
function MapController({
  stores,
  selected,
  reserveBottom,
}: {
  stores: MappableStore[]
  selected: MappableStore | null
  reserveBottom: number
}) {
  const map = useMap()
  const [fitted, setFitted] = useState(false)

  // Fit all stores on first render
  useEffect(() => {
    if (!map || fitted || stores.length === 0) return
    if (stores.length === 1) {
      map.setCenter({ lat: stores[0].lat, lng: stores[0].lng })
      map.setZoom(FOCUS_ZOOM)
    } else {
      const bounds = new google.maps.LatLngBounds()
      stores.forEach(s => bounds.extend({ lat: s.lat, lng: s.lng }))
      map.fitBounds(bounds, {
        top: 40,
        left: 32,
        right: 32,
        bottom: 32 + reserveBottom,
      })
    }
    setFitted(true)
  }, [map, stores, fitted, reserveBottom])

  // Pan to selected store
  useEffect(() => {
    if (!map || !selected) return
    map.panTo({ lat: selected.lat, lng: selected.lng })
    if ((map.getZoom() ?? 0) < FOCUS_ZOOM) {
      map.setZoom(FOCUS_ZOOM)
    }
  }, [map, selected])

  return null
}

interface StoreMapProps<T extends MappableStore> {
  stores:        T[]
  selectedStore: T | null
  onSelectStore: (store: T) => void
  fullDetail?:   boolean
  interactive?:  boolean
}

export default function StoreMap<T extends MappableStore>({
  stores, selectedStore, onSelectStore, interactive = true, fullDetail = false,
}: StoreMapProps<T>) {
  const [infoStore, setInfoStore] = useState<T | null>(null)

  const handleMarkerClick = useCallback((store: T) => {
    onSelectStore(store)
    setInfoStore(store)
  }, [onSelectStore])

  const mapOptions = useMemo(() => ({
    zoomControl: interactive,
    scrollwheel: interactive,
    draggable: interactive,
    disableDoubleClickZoom: !interactive,
    gestureHandling: interactive ? 'auto' as const : 'none' as const,
    keyboardShortcuts: interactive,
    mapTypeControl: false,
    streetViewControl: false,
    fullscreenControl: false,
    styles: [
      /* Slightly warm-toned to match Gripwell brand feel */
      { featureType: 'poi', elementType: 'labels', stylers: [{ visibility: 'off' }] },
      { featureType: 'transit', elementType: 'labels', stylers: [{ visibility: 'off' }] },
    ],
  }), [interactive])

  if (!API_KEY) {
    return (
      <div style={{ width: '100%', height: '100%', minHeight: '260px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#EFEEE8', color: '#6B7280', fontSize: '14px' }}>
        Map unavailable — Google Maps API key not configured.
      </div>
    )
  }

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', minHeight: '260px' }}>
      <APIProvider apiKey={API_KEY}>
        <Map
          defaultCenter={DEFAULT_CENTER}
          defaultZoom={DEFAULT_ZOOM}
          style={{ width: '100%', height: '100%', minHeight: '260px' }}
          mapId="gripwell-store-map"
          {...mapOptions}
        >
          <MapController
            stores={stores}
            selected={selectedStore}
            reserveBottom={fullDetail ? 96 : 0}
          />

          {stores.map(store => (
            <AdvancedMarker
              key={store.id}
              position={{ lat: store.lat, lng: store.lng }}
              onClick={() => handleMarkerClick(store)}
              title={store.name}
            >
              <PinSvg />
            </AdvancedMarker>
          ))}

          {infoStore && (
            <InfoWindow
              position={{ lat: infoStore.lat, lng: infoStore.lng }}
              onCloseClick={() => setInfoStore(null)}
              pixelOffset={[0, -34]}
            >
              <div style={{ fontFamily: 'var(--gw-font, sans-serif)' }}>
                <p style={{ fontWeight: 700, fontSize: '14px', margin: '0 0 2px', color: '#1B1C1E' }}>{infoStore.name}</p>
                <p style={{ fontSize: '12px', color: '#555', margin: 0 }}>{infoStore.address}</p>
                <p style={{ fontSize: '12px', color: '#555', margin: 0 }}>{infoStore.suburb}</p>
              </div>
            </InfoWindow>
          )}
        </Map>
      </APIProvider>
    </div>
  )
}
