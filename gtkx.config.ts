import { defineConfig } from "@gtkx/config";

export default defineConfig({
    libraries: ["Gst-1.0", "GstApp-1.0"],
    applicationId: "eu.rr1111.simplespot",
    applicationIcon: "data/icons",
    deploy: {
        name: "Simplespot",
        summary: "A Linux application built with GTKX",
        description: [
            "Simplespot is built with GTKX. Replace this paragraph with a description of what your application does.",
        ],
        categories: ["Utility"],
    },
});
