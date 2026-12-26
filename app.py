"""Start the StudyBuddy API in a Hugging Face Space."""

import os

import uvicorn

if __name__ == "__main__":
    uvicorn.run(
        "studybuddy.api:app",
        host="0.0.0.0",
        port=int(os.getenv("PORT", "7860")),
    )
