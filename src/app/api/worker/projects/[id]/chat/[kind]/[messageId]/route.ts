import { chatRoutes } from "@/lib/chat/handlers";
import { workerChat } from "@/lib/chat/resolvers";

export const dynamic = "force-dynamic";

const routes = chatRoutes("id", workerChat, "/api/worker/projects/[id]/chat/[kind]/[messageId]");
export const PATCH = routes.PATCH;
export const DELETE = routes.DELETE;
