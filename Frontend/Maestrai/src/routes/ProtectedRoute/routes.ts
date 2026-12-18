import { lazy } from "react"
import { withPermission } from "../../HOCS/withPermissions"
const Chat = lazy(() => import('../../pages/Chat/index'));
const DescribeImage = lazy(() => import('../../pages/DescribeImage/index'));
const MessageDetails = lazy(() => import('../../pages/MessageDetails/index'));
const Projects = lazy(() => import('../../pages/Projects/index'));
const Memory = lazy(() => import('../../pages/Memory/index'));
const Usage = lazy(() => import('../../pages/Usage/index'));
const Trash = lazy(() => import('../../pages/Trash/index'));
const Security = lazy(() => import('../../pages/Security/index'));
const AdminOverview = withPermission(lazy(() => import('../../pages/AdminOverview/index')), 'admin-overview');
const AdminUsers = withPermission(lazy(() => import('../../pages/AdminUsers/index')), 'admin-users');
const AdminConversations = withPermission(lazy(() => import('../../pages/AdminConversations/index')), 'admin-conversations');
const AdminProjects = withPermission(lazy(() => import('../../pages/AdminProjects/index')), 'admin-projects');
const AdminUsage = withPermission(lazy(() => import('../../pages/AdminUsage/index')), 'admin-usage');
const AdminModels = withPermission(lazy(() => import('../../pages/AdminModels/index')), 'admin-models');
const Delegate = withPermission(lazy(() => import('../../pages/Delegate/index')), 'delegate');
import { Navigate } from 'react-router-dom';
import NotFound from "@/pages/NotFound";

export const routeSlice = [
  { path: '/chat', component: Chat },
  { path: '/describe-image', component: DescribeImage },
  { path: '/chat/message/:id', component: MessageDetails },
  { path: '/message-details', component: MessageDetails },
  { path: '/projects', component: Projects },
  { path: '/memory', component: Memory },
  { path: '/usage', component: Usage },
  { path: '/trash', component: Trash },
  { path: '/security', component: Security },
  { path: '/admin', component: () => Navigate({ to: '/admin/overview' }) },
  { path: '/admin/overview', component: AdminOverview },
  { path: '/admin/users', component: AdminUsers },
  { path: '/admin/conversations', component: AdminConversations },
  { path: '/admin/projects', component: AdminProjects },
  { path: '/admin/usage', component: AdminUsage },
  { path: '/admin/models', component: AdminModels },
  { path: '/delegate', component: Delegate },
    { path: '*', component: NotFound },
];