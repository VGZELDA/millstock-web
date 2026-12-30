p_job_id: job.job_id,
            p_token: job.worker_token,
            p_result: null,
            p_error:
              "Could not start the photo worker. Try scanning again.",
          }
        );

        if (finishError) {
          console.error("Photo dispatch cleanup failed", {
            code: finishError.code,
          });
        }

        throw error;
      }

      return json(
        {
          job_id: job.job_id,
          status: "queued",
        },
        202
      );
    }

    const result = await rpc(
      request.method,
      path,
      request.method === "GET" ? {} : await body(request)
    );

    return json(
      result,
      result?.duplicate_review_required === true ? 409 : 200
    );
  } catch (error) {
    if (error instanceof HttpError) {
      return json({ detail: error.message }, error.status);
    }

    console.error(
      "API request failed",
      error instanceof Error ? error.message : "Unknown error"
    );

    return json(
      { detail: "Request failed. Please try again or contact the owner." },
      500
    );
  }
}
