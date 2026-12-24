import { SEARCH_MAX_LENGTH, type SearchResult } from "@hakerl/shared";
import { Controller, Get, Query } from "@nestjs/common";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { ApiError } from "../common/api-error.js";
import { SearchService } from "./search.service.js";

/** Search over everything the signed-in user can see (G1). */
@Controller("search")
export class SearchController {
  constructor(private readonly searches: SearchService) {}

  /** GET /api/search?q=text */
  @Get()
  search(@Auth() auth: AuthContext, @Query("q") q: unknown): Promise<SearchResult> {
    if (typeof q !== "string" || q.length > SEARCH_MAX_LENGTH) {
      throw new ApiError(
        400,
        "INVALID_INPUT",
        `q must be a text of at most ${SEARCH_MAX_LENGTH} characters`,
      );
    }
    return this.searches.search(auth.user, q);
  }
}
