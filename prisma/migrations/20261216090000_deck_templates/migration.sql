-- Defence slides on EduCraft's own templates: which template, the methods the deck must show, its photographs, and the COO's switch for application screens.
ALTER TABLE "PresentationRun" ADD COLUMN     "allowAppScreens" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "methodList" JSONB,
ADD COLUMN     "photos" JSONB,
ADD COLUMN     "templateKey" TEXT;
