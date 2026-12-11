import '@fontsource-variable/archivo/wdth.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { Layout } from './App';
import { AdminPage } from './pages/AdminPage';
import { DropPage, PageMessage } from './pages/DropPage';
import { FairnessPage } from './pages/FairnessPage';
import { Home } from './pages/Home';
import { LivePage } from './pages/LivePage';
import './styles.css';

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/drops/:id', element: <DropPage /> },
      { path: '/drops/:id/live', element: <LivePage /> },
      { path: '/drops/:id/fairness', element: <FairnessPage /> },
      { path: '/admin', element: <AdminPage /> },
      { path: '*', element: <PageMessage title="Nothing on this shelf" body="That page doesn't exist." /> },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
