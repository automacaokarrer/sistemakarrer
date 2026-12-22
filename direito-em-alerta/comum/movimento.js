/* Direito em Alerta — entrada dos blocos ao rolar a página.

   A classe `revelar` é colocada aqui pelo JavaScript, nunca no HTML: se este
   arquivo não carregar, ou se a pessoa tiver pedido menos movimento, a página
   aparece inteira e normal. Nada fica invisível por causa de animação. */

(function () {
  "use strict";

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (!("IntersectionObserver" in window)) return;

  var grupos = [
    ".sinal",
    ".etapa",
    ".inss__etapa",
    ".assunto",
    ".faq__item",
    ".duvida",
    ".direitos__cartao",
    ".sobre__cartao",
    ".orientacao",
    ".formulario",
    ".editorial__texto",
    ".etapas__introducao",
    ".assuntos__introducao",
    ".inss__atencao",
  ];

  var observador = new IntersectionObserver(
    function (entradas) {
      entradas.forEach(function (entrada) {
        if (!entrada.isIntersecting) return;
        entrada.target.classList.add("revelado");
        observador.unobserve(entrada.target);
      });
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }
  );

  var limite = window.innerHeight * 0.9;

  grupos.forEach(function (seletor) {
    var elementos = document.querySelectorAll(seletor);
    Array.prototype.forEach.call(elementos, function (elemento, indice) {
      /* O que já está visível na abertura não entra na animação: evita o
         piscar do bloco que a pessoa está olhando. */
      if (elemento.getBoundingClientRect().top < limite) return;
      elemento.classList.add("revelar");
      elemento.style.setProperty("--atraso", Math.min(indice, 4) * 70 + "ms");
      observador.observe(elemento);
    });
  });
})();
