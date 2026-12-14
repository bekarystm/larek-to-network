CREATE TABLE "adaptation_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"day" integer NOT NULL,
	"store_id" uuid,
	"product_id" integer,
	"rule_code" text NOT NULL,
	"param" text,
	"value_before" integer,
	"value_after" integer,
	"evidence" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "adaptation_params" (
	"id" serial PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"store_id" uuid,
	"product_id" integer,
	"param" text NOT NULL,
	"value" integer NOT NULL,
	CONSTRAINT "adaptation_params_key" UNIQUE NULLS NOT DISTINCT("game_id","store_id","product_id","param")
);
--> statement-breakpoint
CREATE TABLE "automation_rules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"product_id" integer NOT NULL,
	"min_qty" integer NOT NULL,
	"target_qty" integer NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	CONSTRAINT "automation_rules_store_id_product_id_unique" UNIQUE("store_id","product_id"),
	CONSTRAINT "automation_rules_range" CHECK ("automation_rules"."min_qty" > 0 and "automation_rules"."target_qty" >= "automation_rules"."min_qty")
);
--> statement-breakpoint
CREATE TABLE "automation_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"rule_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"day" integer NOT NULL,
	"operation_id" uuid,
	"status" text NOT NULL,
	"min_qty" integer NOT NULL,
	"target_qty" integer NOT NULL,
	"requested_qty" integer NOT NULL,
	"ordered_qty" integer NOT NULL,
	"stock_before" integer NOT NULL,
	"stock_after" integer NOT NULL,
	"cash_before" integer NOT NULL,
	"cash_after" integer NOT NULL,
	"reason" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cash_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"operation_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"store_id" uuid,
	"day" integer NOT NULL,
	"type" text NOT NULL,
	"amount" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "day_report_lines" (
	"game_id" uuid NOT NULL,
	"day" integer NOT NULL,
	"store_id" uuid NOT NULL,
	"product_id" integer NOT NULL,
	"price" integer NOT NULL,
	"demand" integer NOT NULL,
	"sold" integer DEFAULT 0 NOT NULL,
	"lost" integer DEFAULT 0 NOT NULL,
	"ran_out" boolean DEFAULT false NOT NULL,
	CONSTRAINT "day_report_lines_store_id_day_product_id_pk" PRIMARY KEY("store_id","day","product_id")
);
--> statement-breakpoint
CREATE TABLE "day_reports" (
	"game_id" uuid NOT NULL,
	"day" integer NOT NULL,
	"revenue" integer NOT NULL,
	"cogs" integer NOT NULL,
	"write_offs" integer NOT NULL,
	"fixed_costs" integer NOT NULL,
	"operating_profit" integer NOT NULL,
	"supplies" integer NOT NULL,
	"investments" integer NOT NULL,
	"withdrawals" integer NOT NULL,
	"cash_start" integer NOT NULL,
	"cash_end" integer NOT NULL,
	CONSTRAINT "day_reports_game_id_day_pk" PRIMARY KEY("game_id","day")
);
--> statement-breakpoint
CREATE TABLE "game_upgrades" (
	"game_id" uuid NOT NULL,
	"code" text NOT NULL,
	"bought_day" integer NOT NULL,
	CONSTRAINT "game_upgrades_game_id_code_pk" PRIMARY KEY("game_id","code")
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" uuid PRIMARY KEY NOT NULL,
	"player_id" uuid NOT NULL,
	"is_current" boolean DEFAULT true NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"stage" text DEFAULT 'kiosk' NOT NULL,
	"day" integer DEFAULT 1 NOT NULL,
	"phase" text DEFAULT 'morning' NOT NULL,
	"next_customer_no" integer DEFAULT 0 NOT NULL,
	"cash" integer DEFAULT 0 NOT NULL,
	"negative_days" integer DEFAULT 0 NOT NULL,
	"seed" integer NOT NULL,
	"rules_version" integer NOT NULL,
	"adaptation_since_day" integer DEFAULT 1 NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "operations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"day" integer NOT NULL,
	"store_id" uuid,
	"type" text NOT NULL,
	"source" text NOT NULL,
	"note" text,
	"cash_before" integer NOT NULL,
	"cash_after" integer NOT NULL,
	CONSTRAINT "operations_game_id_seq_unique" UNIQUE("game_id","seq")
);
--> statement-breakpoint
CREATE TABLE "player_market_memory" (
	"player_id" uuid NOT NULL,
	"product_id" integer NOT NULL,
	"demand_coef" integer NOT NULL,
	"cost_coef" integer NOT NULL,
	CONSTRAINT "player_market_memory_player_id_product_id_pk" PRIMARY KEY("player_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "players" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" integer PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"base_cost" integer NOT NULL,
	"ref_price" integer NOT NULL,
	"base_demand" integer NOT NULL,
	"shelf_life_days" integer,
	"min_stage" text NOT NULL,
	CONSTRAINT "products_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "stock_batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"product_id" integer NOT NULL,
	"supply_operation_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"qty_received" integer NOT NULL,
	"qty_left" integer NOT NULL,
	"unit_cost" integer NOT NULL,
	"expires_day" integer,
	CONSTRAINT "stock_batches_left_range" CHECK ("stock_batches"."qty_left" >= 0 and "stock_batches"."qty_left" <= "stock_batches"."qty_received")
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" serial PRIMARY KEY NOT NULL,
	"operation_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"product_id" integer NOT NULL,
	"batch_id" uuid NOT NULL,
	"type" text NOT NULL,
	"qty_delta" integer NOT NULL,
	"unit_cost" integer NOT NULL,
	"unit_price" integer,
	"stock_before" integer NOT NULL,
	"stock_after" integer NOT NULL,
	CONSTRAINT "stock_movements_balance" CHECK ("stock_movements"."stock_after" = "stock_movements"."stock_before" + "stock_movements"."qty_delta" and "stock_movements"."stock_after" >= 0)
);
--> statement-breakpoint
CREATE TABLE "store_products" (
	"store_id" uuid NOT NULL,
	"product_id" integer NOT NULL,
	"price" integer NOT NULL,
	CONSTRAINT "store_products_store_id_product_id_pk" PRIMARY KEY("store_id","product_id"),
	CONSTRAINT "store_products_price_positive" CHECK ("store_products"."price" > 0)
);
--> statement-breakpoint
CREATE TABLE "stores" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"no" integer NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"opened_day" integer NOT NULL,
	CONSTRAINT "stores_game_id_no_unique" UNIQUE("game_id","no")
);
--> statement-breakpoint
ALTER TABLE "adaptation_events" ADD CONSTRAINT "adaptation_events_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "adaptation_events" ADD CONSTRAINT "adaptation_events_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "adaptation_events" ADD CONSTRAINT "adaptation_events_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "adaptation_params" ADD CONSTRAINT "adaptation_params_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "adaptation_params" ADD CONSTRAINT "adaptation_params_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "adaptation_params" ADD CONSTRAINT "adaptation_params_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_rule_id_automation_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."automation_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_operation_id_operations_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."operations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_entries" ADD CONSTRAINT "cash_entries_operation_id_operations_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."operations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_entries" ADD CONSTRAINT "cash_entries_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_entries" ADD CONSTRAINT "cash_entries_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_report_lines" ADD CONSTRAINT "day_report_lines_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_report_lines" ADD CONSTRAINT "day_report_lines_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_report_lines" ADD CONSTRAINT "day_report_lines_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_reports" ADD CONSTRAINT "day_reports_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_upgrades" ADD CONSTRAINT "game_upgrades_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operations" ADD CONSTRAINT "operations_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operations" ADD CONSTRAINT "operations_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_market_memory" ADD CONSTRAINT "player_market_memory_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_market_memory" ADD CONSTRAINT "player_market_memory_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_supply_operation_id_operations_id_fk" FOREIGN KEY ("supply_operation_id") REFERENCES "public"."operations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_operation_id_operations_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."operations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_batch_id_stock_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."stock_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_products" ADD CONSTRAINT "store_products_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_products" ADD CONSTRAINT "store_products_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "adaptation_events_game" ON "adaptation_events" USING btree ("game_id","day");--> statement-breakpoint
CREATE INDEX "automation_runs_game" ON "automation_runs" USING btree ("game_id","day");--> statement-breakpoint
CREATE INDEX "cash_entries_game_day" ON "cash_entries" USING btree ("game_id","day");--> statement-breakpoint
CREATE INDEX "cash_entries_operation" ON "cash_entries" USING btree ("operation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "games_one_current" ON "games" USING btree ("player_id") WHERE "games"."is_current";--> statement-breakpoint
CREATE INDEX "operations_game_day" ON "operations" USING btree ("game_id","day");--> statement-breakpoint
CREATE INDEX "stock_batches_store" ON "stock_batches" USING btree ("store_id","product_id");--> statement-breakpoint
CREATE INDEX "stock_movements_operation" ON "stock_movements" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX "stock_movements_store" ON "stock_movements" USING btree ("store_id","product_id");