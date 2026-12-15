ALTER TABLE "stock_count_lines" DROP CONSTRAINT "stock_count_lines_counted";--> statement-breakpoint
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_counted" CHECK (("stock_count_lines"."counted" is null or "stock_count_lines"."expected" is not null)
        and ("stock_count_lines"."counted" is null) = ("stock_count_lines"."difference" is null)
        and ("stock_count_lines"."counted" is null) = ("stock_count_lines"."value" is null)
        and ("stock_count_lines"."counted" is null or "stock_count_lines"."counted" >= 0));