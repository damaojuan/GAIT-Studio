"""Local API for the single-user desktop workspace."""

import os
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import create_engine
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .agent import Agent, agent_routes, db
from .bridge import ROOT


def build_app(url=None):
    @asynccontextmanager
    async def lifespan(app):
        directory = ROOT / "outputs"
        directory.mkdir(exist_ok=True)
        target = url or os.getenv("GAIT_STUDIO_DATABASE_URL") or (
            "sqlite:///" + (directory / "studio.db").as_posix()
        )
        engine = create_engine(target)
        try:
            db.metadata.create_all(engine)
            app.state.agent = Agent(engine)
            try:
                yield
            finally:
                app.state.agent.close()
        finally:
            engine.dispose()

    app = FastAPI(title="GAIT Studio", lifespan=lifespan)
    app.add_middleware(
        TrustedHostMiddleware,
        allowed_hosts=["localhost", "127.0.0.1", "testserver", "[::1]"],
    )

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        return JSONResponse({"detail": "invalid_request"}, 422)

    @app.middleware("http")
    async def protect(request, call_next):
        origin = request.headers.get("origin")
        if origin:
            try:
                parsed = urlsplit(origin)
                trusted = (
                    parsed.scheme == request.url.scheme
                    and parsed.netloc == request.headers.get("host")
                )
            except ValueError:
                trusted = False
            if not trusted:
                return JSONResponse({"detail": "origin"}, 403)
        if request.method == "POST" and (
            request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
            != "application/json"
        ):
            return JSONResponse({"detail": "content_type"}, 403)
        response = await call_next(request)
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        return response

    @app.get("/api/v1/health")
    def health():
        return {"service": "gait-studio"}

    agent_routes(app)
    dist = ROOT / "frontend/dist"

    @app.get("/{path:path}", include_in_schema=False)
    def site(path: str):
        if path == "api" or path.startswith("api/"):
            raise HTTPException(404)
        candidate = (dist / path).resolve()
        if not candidate.is_relative_to(dist.resolve()):
            raise HTTPException(404)
        if candidate.is_file():
            return FileResponse(candidate)
        if (dist / "index.html").is_file() and "." not in path:
            return FileResponse(dist / "index.html")
        raise HTTPException(404, "Build the Studio frontend first")

    return app


app = build_app()
