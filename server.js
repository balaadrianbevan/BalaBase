
const http = require("http");

const PORT = process.env.PORT || 3000;

const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");

    if (req.url === "/") {
        res.writeHead(200);
        res.end(JSON.stringify({
            name: "BalaBase",
            message: "Welcome to BalaBase Core Server!",
            status: "running"
        }));
    }

    else if (req.url === "/health") {
        res.writeHead(200);
        res.end(JSON.stringify({
            status: "healthy",
            service: "BalaBase"
        }));
    }

    else {
        res.writeHead(404);
        res.end(JSON.stringify({
            error: "Endpoint not found"
        }));
    }
});

server.listen(PORT, "0.0.0.0", () => {
    console.log(`BalaBase running on port ${PORT}`);
});
