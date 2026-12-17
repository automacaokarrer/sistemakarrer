/**
 * Conferência dos campos da ficha do cliente ENQUANTO a pessoa preenche.
 *
 * Antes, o erro só aparecia depois de clicar em salvar, numa mensagem no topo da ficha: quem
 * digitava o CPF errado só descobria no fim. Estas regras são as mesmas do servidor — o servidor
 * continua sendo quem decide (ninguém salva nada só porque o navegador deixou), mas aqui o aviso
 * sai na hora, no campo certo.
 *
 * Cada função devolve a mensagem do problema, ou `null` quando está tudo certo.
 * Campo vazio NUNCA é erro aqui: o obrigatório é marcado no próprio formulário.
 */

function digitos(value: string): string {
  return value.replace(/\D/g, "");
}

export function validarNome(value: string): string | null {
  const texto = value.trim();
  if (!texto) return null;
  if (texto.replace(/[^\p{L}]/gu, "").length < 2) return "Informe o nome do cliente.";
  return null;
}

export function validarCpf(value: string): string | null {
  const cpf = digitos(value);
  if (!cpf) return null;
  if (cpf.length !== 11) return "O CPF precisa ter 11 dígitos.";
  if (/^(\d)\1+$/.test(cpf)) return "CPF inválido.";
  for (let posicao = 9; posicao < 11; posicao++) {
    let soma = 0;
    for (let index = 0; index < posicao; index++) soma += Number(cpf[index]) * (posicao + 1 - index);
    if (((soma * 10) % 11) % 10 !== Number(cpf[posicao])) return "CPF inválido. Confira os números.";
  }
  return null;
}

export function validarTelefone(value: string): string | null {
  const numero = digitos(value);
  if (!numero) return null;
  // Aceita com ou sem o 55 na frente; o que importa é sobrar DDD + número.
  const nacional = numero.startsWith("55") && numero.length > 11 ? numero.slice(2) : numero;
  if (nacional.length < 10) return "Faltam números. Use DDD e o número completo.";
  if (nacional.length > 11) return "Número longo demais. Confira o DDD.";
  const ddd = Number(nacional.slice(0, 2));
  if (ddd < 11 || ddd > 99) return "DDD inválido.";
  if (nacional.length === 11 && nacional[2] !== "9") return "Celular com 9 dígitos começa com 9 depois do DDD.";
  return null;
}

export function validarEmail(value: string): string | null {
  const texto = value.trim();
  if (!texto) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(texto)) return "E-mail inválido. Confira o endereço.";
  return null;
}

export function validarCep(value: string): string | null {
  const cep = digitos(value);
  if (!cep) return null;
  if (cep.length !== 8) return "O CEP precisa ter 8 dígitos.";
  return null;
}

export function validarNascimento(value: string): string | null {
  const texto = value.trim();
  if (!texto) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return "Data inválida.";
  const data = Date.parse(`${texto}T12:00:00`);
  if (Number.isNaN(data)) return "Data inválida.";
  if (data > Date.now()) return "A data de nascimento não pode estar no futuro.";
  if (Number(texto.slice(0, 4)) < 1900) return "Ano muito antigo. Confira a data.";
  return null;
}

export function validarRg(value: string): string | null {
  const texto = value.trim();
  if (!texto) return null;
  if (!/^[0-9A-Za-z][0-9A-Za-z.\-/ ]{2,}$/.test(texto)) return "RG inválido. Use números e letras, com ponto, barra ou hífen.";
  return null;
}

export function validarInstagram(value: string): string | null {
  const texto = value.trim();
  if (!texto) return null;
  const perfil = texto
    .replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/^instagram\.com\//i, "")
    .replace(/^@/, "").split(/[/?#]/)[0].trim();
  if (!/^[A-Za-z0-9._]{1,30}$/.test(perfil)) return "Perfil inválido. Use @perfil ou o endereço do Instagram.";
  return null;
}
