import { lazy } from "react"
import { hocComponent } from "../../HOCS/AuthHOC"
const Chat = lazy(() => import('../../pages/Chat/index'));
const DescribeImage = lazy(() => import('../../pages/DescribeImage/index'));
const MessageDetails = lazy(() => import('../../pages/MessageDetails/index'));
const Projects = lazy(() => import('../../pages/Projects/index'));
const Memory = lazy(() => import('../../pages/Memory/index'));
const Usage = lazy(() => import('../../pages/Usage/index'));
const Trash = lazy(() => import('../../pages/Trash/index'));
const Security = lazy(() => import('../../pages/Security/index'));
const AdminOverview = lazy(() => import('../../pages/AdminOverview/index'));
const AdminUsers = lazy(() => import('../../pages/AdminUsers/index'));
const AdminConversations = lazy(() => import('../../pages/AdminConversations/index'));
const AdminProjects = lazy(() => import('../../pages/AdminProjects/index'));
const AdminUsage = lazy(() => import('../../pages/AdminUsage/index'));
const AdminModels = lazy(() => import('../../pages/AdminModels/index'));
const Delegate = lazy(() => import('../../pages/Delegate/index'));
import { Navigate } from 'react-router-dom';
import NotFound from "@/pages/NotFound";
// const MainRoute = lazy(() => import("../../pages/MainPage/index"))
// const ProtectedMainRoute = hocComponent(MainRoute)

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