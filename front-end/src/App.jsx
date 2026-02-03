import React from "react"
import {
  Route,
  createBrowserRouter,
  createRoutesFromElements,
  RouterProvider,
} from "react-router-dom"
import MainLayout from "./layouts/MainLayout";
import Alerts from './pages/Alerts';
import Monitoring from './pages/Monitoring';
import Reports  from './pages/Reports'
import Wells  from './pages/Wells';
import Overview  from './pages/Overview';

const router = createBrowserRouter(
  createRoutesFromElements(
    <Route path="/" element={<MainLayout />}>
      <Route index element={< Overview/>} />
      <Route path="/Wells" element={<Wells/>}/>
      <Route path="/Monitoring" element={<Monitoring/>}/>
      <Route path="/Alerts" element={<Alerts/>}/>
      <Route path="/Reports" element={<Reports/>}/>
    </Route>
  )
)

export default function App() {
  return <RouterProvider router={router} />
}
