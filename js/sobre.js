
document.addEventListener("DOMContentLoaded", () => {

    // =====================================
    // ANO AUTOMÁTICO NO FOOTER
    // =====================================

    const yearElement = document.getElementById("current-year");

    if (yearElement) {
        yearElement.textContent = new Date().getFullYear();
    }


    // =====================================
    // ANIMAÇÃO DE ENTRADA DOS CARDS
    // =====================================

    const revealElements = document.querySelectorAll(".reveal");

    const observer = new IntersectionObserver((entries, observer) => {

        entries.forEach((entry) => {

            if (entry.isIntersecting) {
                entry.target.classList.add("visible");

                observer.unobserve(entry.target);
            }

        });

    }, {
        threshold: 0.12
    });

    revealElements.forEach((element) => {
        observer.observe(element);
    });

    const lazyVideos = document.querySelectorAll("video[data-lazy-autoplay]");
    const playVideo = (video) => {
        const playback = video.play();
        if (playback && playback.catch) {
            playback.catch((error) => {
                console.warn("Não foi possível iniciar o vídeo da seção.", error);
            });
        }
    };

    if ("IntersectionObserver" in window) {
        const videoObserver = new IntersectionObserver((entries, observer) => {
            entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                playVideo(entry.target);
                observer.unobserve(entry.target);
            });
        }, { rootMargin: "200px 0px" });

        lazyVideos.forEach((video) => videoObserver.observe(video));
    } else {
        lazyVideos.forEach(playVideo);
    }

    // =====================================
    // BOTÃO DE FAVORITAR IMÓVEL
    // =====================================

    const favoriteButton = document.querySelector(".favorite-button");

    if (favoriteButton) {

        favoriteButton.addEventListener("click", () => {

            const isActive = favoriteButton.classList.toggle("active");

            favoriteButton.textContent = isActive ? "♥" : "♡";

            favoriteButton.setAttribute(
                "aria-pressed",
                String(isActive)
            );

        });

    }


    // =====================================
    // ANIMAÇÃO SUAVE DOS LINKS INTERNOS
    // =====================================

    const internalLinks = document.querySelectorAll('a[href^="#"]');

    internalLinks.forEach((link) => {

        link.addEventListener("click", (event) => {

            const targetId = link.getAttribute("href");

            if (!targetId || targetId === "#") return;

            const target = document.querySelector(targetId);

            if (!target) return;

            event.preventDefault();

            target.scrollIntoView({
                behavior: "smooth",
                block: "start"
            });

        });

    });

});