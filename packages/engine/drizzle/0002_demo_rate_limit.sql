CREATE TABLE "demo_rate_limit" (
	"ip_hash" text NOT NULL,
	"bucket" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"hits" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "demo_rate_limit_ip_hash_bucket_window_start_pk" PRIMARY KEY("ip_hash","bucket","window_start")
);
