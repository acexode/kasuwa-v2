// W24-D phase 1 sample data, replaced by the API in phase 2.
import type { MapPoints } from './use-map-points';

export const SAMPLE_POINTS: Record<string, MapPoints> = {
  checkIn: {
    unlocated: 2,
    points: [
      { id: 'c1', label: 'Okafor and Sons Trading, Ikeja', lat: 6.6018, lng: 3.3515 },
      { id: 'c2', label: 'Eko Fresh Foods, Lekki Phase 1', lat: 6.4474, lng: 3.4703 },
      { id: 'c3', label: 'Mama Put Supplies, Surulere', lat: 6.5059, lng: 3.3509 },
      { id: 'c4', label: 'Ibrahim Musa Stores, Sabon Gari Kano', lat: 12.0022, lng: 8.5919 },
      { id: 'c5', label: 'Garki Wholesale Mart, Abuja', lat: 9.0338, lng: 7.4886 },
      { id: 'c6', label: 'Port Harcourt Cold Chain, Trans-Amadi', lat: 4.8156, lng: 7.0498 },
      { id: 'c7', label: 'Ariaria Market Traders, Aba', lat: 5.1066, lng: 7.3667 },
    ],
  },
  company: {
    unlocated: 11,
    points: [
      { id: 'a1', label: 'Dangote Distribution Depot, Apapa', lat: 6.4489, lng: 3.3619 },
      { id: 'a2', label: 'Kaduna Grain Hub', lat: 10.5105, lng: 7.4165 },
      { id: 'a3', label: 'Onitsha Main Market Traders', lat: 6.1496, lng: 6.7857 },
    ],
  },
};
