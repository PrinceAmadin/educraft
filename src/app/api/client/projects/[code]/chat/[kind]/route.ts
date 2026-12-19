import { chatRoutes } from "@/lib/chat/handlers";
import { clientChat } from "@/lib/chat/resolvers";

export const dynamic = "force-dynamic";

const routes = chatRoutes("code", clientChat, "/api/client/projects/[code]/chat/[kind]");
export const GET = routes.GET;
export const POST = routes.POST;
export const PUT = routes.PUT;
