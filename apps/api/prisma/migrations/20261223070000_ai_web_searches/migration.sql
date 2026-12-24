-- K10: how often a call searched the web. The price of the searches is part of cost_usd.
ALTER TABLE "ai_calls" ADD COLUMN "web_searches" INTEGER NOT NULL DEFAULT 0;
