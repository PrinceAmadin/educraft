import { chatRoutes } from "@/lib/chat/handlers";
import { staffChat } from "@/lib/chat/resolvers";

export const dynamic = "force-dynamic";

const routes = chatRoutes("id", staffChat, "/api/admin/projects/[id]/chat/[kind]/[messageId]");
export const PATCH = routes.PATCH;
export const DELETE = routes.DELETE;
