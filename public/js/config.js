/* Reads values generated from .env (public/env.js). Safe defaults if missing. */
const _E = window.__ENV__ || {};
const CFG = {
  DEFAULT_LANG: ['mr', 'hi', 'en'].includes(_E.DEFAULT_LANG) ? _E.DEFAULT_LANG : 'mr',
  EMERGENCY_NUMBER: /^[0-9+]{2,15}$/.test(_E.EMERGENCY_NUMBER || '') ? _E.EMERGENCY_NUMBER : '108',
  GEOCODER_URL: _E.GEOCODER_URL || '/api/geocode',
  MAPS_SEARCH_URL: _E.MAPS_SEARCH_URL || 'https://www.google.com/maps/search/'
};
