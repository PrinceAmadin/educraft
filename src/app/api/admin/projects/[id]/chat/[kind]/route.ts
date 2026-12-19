import { chatRoutes } from "@/lib/chat/handlers";
import { staffChat } from "@/lib/chat/resolvers";

export const dynamic = "force-dynamic";

const routes = chatRoutes("id", staffChat, "/api/admin/projects/[id]/chat/[kind]");
export const GET = routes.GET;
export const POST = routes.POST;
export const PUT = routes.PUT;
