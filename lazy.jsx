/* Screens loaded on demand: the first time one is drawn its module is fetched; until then a short "טוען…" shows. */
import React, { Suspense } from 'react';
const later = (load, name) => { const C = React.lazy(() => load().then(m => ({ default: m[name] }))); const W = (p) => <Suspense fallback={<div className="mg-empty">טוען…</div>}><C {...p} /></Suspense>; W.displayName = name; return W; };
export const SearchView = later(() => import('./screens/search.jsx'), 'SearchView');
export const LaunchView = later(() => import('./screens/launch.jsx'), 'LaunchView');
export const CoachView = later(() => import('./screens/launch.jsx'), 'CoachView');
export const AllView = later(() => import('./screens/launch.jsx'), 'AllView');
export const SettingsView = later(() => import('./screens/settings.jsx'), 'SettingsView');
export const HelpView = later(() => import('./screens/settings.jsx'), 'HelpView');
export const UsersView = later(() => import('./screens/settings.jsx'), 'UsersView');
export const TaxTab = later(() => import('./screens/taxfiles.jsx'), 'TaxTab');
export const ExportTab = later(() => import('./screens/taxfiles.jsx'), 'ExportTab');
