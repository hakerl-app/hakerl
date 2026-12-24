-- A saved filter of a project may group by a choice of its own fields (A15): "field:" and the
-- id of the field. Which field it is, the API checks; a filter for all projects has none.
ALTER TABLE "saved_filters" DROP CONSTRAINT "saved_filters_grouping_check";
ALTER TABLE "saved_filters" ADD CONSTRAINT "saved_filters_grouping_check"
    CHECK (
        "grouping" IN ('column', 'person', 'label', 'priority', 'due', 'customer')
        OR ("project_id" IS NOT NULL
            AND "grouping" ~ '^field:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    );
