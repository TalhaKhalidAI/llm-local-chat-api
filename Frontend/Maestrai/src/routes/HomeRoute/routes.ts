import { lazy } from 'react';
import { Navigate } from 'react-router-dom';
import withAuth from '../../HOCS/AuthHOCookie';
const Login = lazy(() => import('../../pages/Login/index'));
const Signup = lazy(() => import('../../pages/Signup/index'));
const AdminLogin = lazy(() => import('../../pages/AdminLogin/index'));
const ProtectedMainRoute = lazy(() => import('../ProtectedRoute/index'));
const NotFound = lazy(() => import('../../pages/NotFound/index'));
const ProtectedMainRouteWithAuth = withAuth(ProtectedMainRoute);
export const routeSlice = [
  { path: '/', component: () => Navigate({ to: '/login' }) },
  { path: '/login', component: Login },
  { path: '/signup', component: Signup },
  { path: '/admin/login', component: AdminLogin },
{ path: '/*', component: ProtectedMainRouteWithAuth  },
  { path: '*', component: NotFound },
];
