-- Trusted payment links (8 Dec 2026): the CEO lets a client start with no payment.
ALTER TABLE "PaymentPlanOffer" ADD COLUMN     "trusted" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Project" ADD COLUMN     "trustOpen" BOOLEAN NOT NULL DEFAULT false;
