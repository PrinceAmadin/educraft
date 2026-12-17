import { chatRoutes } from "@/lib/chat/handlers";
import { clientChat } from "@/lib/chat/resolvers";

export const dynamic = "force-dynamic";

const routes = chatRoutes("code", clientChat, "/api/client/projects/[code]/chat/[kind]/[messageId]");
export const PATCH = routes.PATCH;
export const DELETE = routes.DELETE;
