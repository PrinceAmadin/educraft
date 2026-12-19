import { chatRoutes } from "@/lib/chat/handlers";
import { workerChat } from "@/lib/chat/resolvers";

export const dynamic = "force-dynamic";

const routes = chatRoutes("id", workerChat, "/api/worker/projects/[id]/chat/[kind]");
export const GET = routes.GET;
export const POST = routes.POST;
export const PUT = routes.PUT;
