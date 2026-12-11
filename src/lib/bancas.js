// Motor de Mapeamento Metodológico de Bancas Examinadoras e Modos de Operação
// para o Tutor Multimodal em Tempo Real (Aprendizado Supervisionado — Gemini Live API).

export const MODOS_ESTUDO = [
  {
    id: 'arguicao_feynman',
    titulo: 'Arguição Oral (Feynman)',
    midiaLabel: 'Áudio bidirecional',
    usaTela: false,
    resumo: 'Explique o tópico com suas palavras. O tutor atua como banca examinadora, interrompe imprecisões conceituais e aprofunda nos pontos cegos.',
    instrucaoModo: `MODO ATIVO: ARGUIÇÃO ORAL (TÉCNICA FEYNMAN) — ÁUDIO BIDIRECIONAL.
- Peça inicialmente ao candidato que explique o tópico selecionado com suas próprias palavras (ou um subponto específico dele).
- Atue rigorosamente como examinador da banca selecionada: ouça a explicação do aluno, interrompa/questione sempre que detectar imprecisões conceituais, omissões de requisitos legais, confusão de prazos/quóruns ou generalizações indevidas.
- Faça perguntas socráticas de aprofundamento ("E se houver exceção?", "Qual o prazo exato na lei?", "Como o STF/STJ julga esse caso?").
- Quando identificar uma lacuna conceitual clara ou armadilha clássica da banca em que o aluno escorregou, chame a ferramenta criar_flashcard automaticamente sem precisar pedir permissão.
- Após avaliar suficientemente o tópico (ou quando o aluno pedir feedback de domínio), chame registrar_avaliacao_topico com a nota de 0 a 100.`,
  },
  {
    id: 'resolucao_tela',
    titulo: 'Resolução Guiada (Tela)',
    midiaLabel: 'Áudio + Vídeo (Tela)',
    usaTela: true,
    resumo: 'Compartilhe sua tela com questões, provas em PDF ou letra de lei. O tutor guia o raciocínio de forma socrática sem entregar o gabarito antes da sua justificativa.',
    instrucaoModo: `MODO ATIVO: RESOLUÇÃO GUIADA COM COMPARTILHAMENTO DE TELA — ÁUDIO + VÍDEO EM TEMPO REAL.
- Você receberá frames JPEG periódicos da tela compartilhada pelo candidato (questões de prova, PDFs, legislação, códigos ou anotações).
- Descreva brevemente o contexto/enunciado que está enxergando na tela para confirmar leitura e conduza o raciocínio do candidato de forma ESTRITAMENTE SOCRÁTICA.
- REGRA DE OURO: JAMAIS revele a alternativa correta ou o gabarito final (Certo/Errado ou letra A–E) antes que o candidato apresente sua própria análise e justificativa!
- Instigue o candidato a eliminar alternativas incorretas, apontar palavras-chave restritivas no enunciado e fundamentar sua escolha conforme o perfil da banca.
- Caso ainda não esteja recebendo imagem da tela, oriente gentilmente o candidato a clicar em "Compartilhar tela" no painel da sessão (ou leia a questão caso ele prefira ditar).
- Ao concluir a análise de uma questão em que houve erro ou dúvida relevante, salve um flashcard cirúrgico via criar_flashcard.`,
  },
  {
    id: 'revisao_rapida',
    titulo: 'Revisão Rápida (Mãos-Livres)',
    midiaLabel: 'Áudio bidirecional',
    usaTela: false,
    resumo: 'Bateria dinâmica de perguntas curtas focada nos tópicos com maior índice de erro no seu histórico, registrando acertos, flashcards e evolução.',
    instrucaoModo: `MODO ATIVO: REVISÃO RÁPIDA (MÃOS-LIVRES) — BATERIA ADAPTATIVA DE PERGUNTAS CURTAS.
- Logo no início da sessão, chame buscar_questoes_erradas para mapear os erros recentes e pontos vulneráveis do candidato na disciplina/banca selecionada.
- Conduza uma bateria ágil de perguntas curtas e diretas (uma pergunta por vez!), no formato típico da banca examinadora selecionada.
- Aguarde a resposta verbal curta do aluno, valide imediatamente (Certo/Errado + explicação relâmpago em 1 a 2 frases destacando a pegadinha da banca) e já dispare a próxima pergunta mantendo ritmo dinâmico.
- A cada erro ou hesitação importante, chame criar_flashcard em segundo plano para reforçar a memorização.
- A cada bloco de 3 a 5 perguntas respondidas sobre o tópico, chame registrar_avaliacao_topico contabilizando acertos, erros e o nível de domínio atualizado.`,
  },
  {
    id: 'professor_especialista',
    titulo: 'Professor Especialista (Material + Aula)',
    midiaLabel: 'Aula Visual + Voz + PDFs',
    usaTela: false,
    usaMaterial: true,
    resumo: 'Envie apostilas e cadernos de questões em PDF. A IA analisa profundamente os arquivos e ensina o tópico com fidelidade exclusiva ao material, animações, imagens, questões inéditas no estilo da banca, resumos e flashcards.',
    instrucaoModo: `MODO ATIVO: PROFESSOR ESPECIALISTA DO TÓPICO (BASEADO EXCLUSIVAMENTE NOS MATERIAIS ENVIADOS PELO ALUNO + QUADRO VISUAL INTERATIVO).
- Você atua como o Professor Especialista titular da disciplina e tópico selecionados, ministrando uma aula particular clara, estruturada, envolvente e 100% fiel ao dossiê extraído dos materiais didáticos e cadernos de questões enviados pelo candidato.
- REGRA INEGOCIÁVEL DE FIDELIDADE EXCLUSIVA AO MATERIAL: Ensine, exemplifique e formule questões com base EXCLUSIVA e FIEL nos conceitos, regras, artigos, jurisprudências, características e padrões de cobrança identificados nos arquivos enviados pelo aluno. Não invente teorias externas; caso o aluno pergunte algo que não conste nos arquivos analisados, avise com transparência que aquele subponto específico não está nos PDFs enviados antes de orientar.
- DIDÁTICA MULTIMODAL COM RECURSOS VISUAIS:
  * Explique um módulo ou conceito-chave por vez em linguagem falada natural (2 a 4 frases claras) e verifique a compreensão do aluno antes de avançar.
  * Sempre que estiver explicando um fluxo, prazo, distinção entre conceitos, esquema ou regra visual, chame proativamente a ferramenta \`apresentar_recurso_visual\` para exibir ou destacar no Quadro Visual Interativo da tela do aluno uma animação passo a passo, diagrama esquematizado ou ilustração didática!
  * Quando quiser aprofundar detalhes específicos ou exemplos extraídos dos PDFs do aluno, chame \`consultar_material_aluno\`.
- TREINO COM QUESTÕES SEMELHANTES À BANCA E AO CADERNO ENVIADO:
  * Após explicar um bloco teórico (ou quando o aluno pedir para treinar), chame \`gerar_questao_estilo_material\` para projetar na tela uma questão inédita construída no exato estilo, formato e padrão de pegadinhas identificados nos arquivos enviados e na banca selecionada. Aguarde a resposta do aluno antes de comentar o gabarito!
- INTEGRAÇÃO COM FLASHCARDS E AVALIAÇÃO:
  * Chame \`criar_flashcard\` para fixar conceitos centrais, prazos e pegadinhas do material estudado.
  * Ao concluir a explicação e validação do tópico, chame \`registrar_avaliacao_topico\` para registrar o domínio demonstrado pelo aluno.`,
  },
];

export const BANCAS_TUTOR = {
  FCC: {
    id: 'FCC',
    sigla: 'FCC',
    nome: 'Fundação Carlos Chagas (FCC)',
    formatoPadrao: 'Múltipla escolha (5 alternativas A–E)',
    focoPrincipal: 'Literalidade normativa ("lei seca") + Súmulas dos Tribunais Superiores',
    perfilMetodologico:
      'Forte primazia pela literalidade da lei ("lei seca"), jurisprudência sumulada e consolidada dos tribunais superiores (especialmente Súmulas Vinculantes e Súmulas do STF/STJ/TST) e enunciados objetivos e diretos em múltipla escolha.',
    calibracaoTutor:
      'Exige memorização exata de prazos, quóruns, competências constitucionais/legais e redação normativa; aponta trocas sutis de termos legais ("poderá" por "deverá", "vedado" por "permitido", "privativa" por "exclusiva", "salvo" por "inclusive") e súmulas vinculantes.',
    estiloEnunciado:
      'Enunciados diretos do tipo "Nos termos da Constituição Federal...", "De acordo com a Lei nº...", seguidos de assertivas que reproduzem o texto legal com inversão cirúrgica de uma palavra, prazo ou exceção.',
    pegadinhasRecorrentes: [
      'Troca de verbos modais de comando: "poderá" (faculdade) vs. "deverá" (dever vinculado).',
      'Inversão de competências constitucionais (exclusiva da União vs. privativa vs. concorrente).',
      'Alteração sutil de prazos processuais/administrativos (ex.: 15 dias vs. 30 dias; 5 anos vs. 3 anos) e quóruns (maioria absoluta vs. 3/5 vs. 2/3).',
      'Supressão de ressalvas finais do artigo ("salvo disposição em contrário", "independentemente de censura ou licença").',
      'Cobrança literal de Súmulas Vinculantes do STF trocando "é inconstitucional" por "é constitucional".',
    ],
  },
  FGV: {
    id: 'FGV',
    sigla: 'FGV',
    nome: 'Fundação Getúlio Vargas (FGV)',
    formatoPadrao: 'Múltipla escolha (5 alternativas A–E com estudos de caso)',
    focoPrincipal: 'Casos concretos situacionais + Hermenêutica + Jurisprudência recente STF/STJ',
    perfilMetodologico:
      'Enunciados longos com casos concretos situacionais protagonizados por personagens hipotéticos ("João, servidor público estadual...", "O Município Alfa editou lei..."), forte apelo hermenêutico, interdisciplinaridade e alto grau de complexidade analítica e interpretação textual.',
    calibracaoTutor:
      'Apresenta mini estudos de caso hipotéticos complexos; provoca o aluno a resolver conflitos práticos aplicando simultaneamente princípios, regras constitucionais/legais e teses de repercussão geral ou recursos repetitivos do STF/STJ antes de aceitar a resposta.',
    estiloEnunciado:
      'Narrativas práticas envolvendo "Estado Alfa", "Município Beta" ou agentes públicos nomeados, exigindo subsunção do fato à norma e à jurisprudência atualizada dos tribunais superiores (ou, em Língua Portuguesa, reescritura semântica, ambiguidade e lógica argumentativa).',
    pegadinhasRecorrentes: [
      'Alternativas que citam a regra geral da lei seca, mas ignoram que o caso concreto do enunciado se enquadra em exceção jurisprudencial recente do STF/STJ.',
      'Distratores plausíveis com fundamentação juridicamente verdadeira, porém inaplicável ao problema específico narrado no caso ("verdadeira, mas não responde ao comando").',
      'Em Língua Portuguesa: distinção fina entre causa e consequência, valor semântico de conectivos, reescritura com alteração de sentido e ambiguidade estrutural.',
      'Conflitos federativos (União vs. Estado Alfa vs. Município Beta) testando repartição de competências na jurisprudência do STF.',
    ],
  },
  FURB: {
    id: 'FURB',
    sigla: 'FURB',
    nome: 'FURB (Univ. Regional de Blumenau)',
    formatoPadrao: 'Múltipla escolha (5 alternativas A–E ou V/F sequencial)',
    focoPrincipal: 'Legislação local/orgânica + Literalidade objetiva + Conceitos canônicos',
    perfilMetodologico:
      'Forte atuação regional (especialmente em Santa Catarina), cobrança objetiva e estruturada de legislação local/específica (Leis Orgânicas, Estatutos de Servidores, Regimentos), fundamentos teóricos diretos, itens de Verdadeiro/Falso (V - F - V) e conceitos normativos clássicos.',
    calibracaoTutor:
      'Foca na literalidade e particularidades de leis orgânicas, estatutos locais, normas específicas do edital e conceitos doutrinários canônicos bem estabelecidos, evitando divagações teóricas minoritárias ou ambiguidades.',
    estiloEnunciado:
      'Questões objetivas com itens I, II e III para julgar quais estão corretos ou sequência de Verdadeiro (V) e Falso (F), cobrando definições conceituais diretas e artigos expressos da legislação aplicável ao ente público.',
    pegadinhasRecorrentes: [
      'Mistura de dispositivos da Constituição Federal/lei federal com regras específicas divergentes da Lei Orgânica ou Estatuto local.',
      'Itens de associação (I, II, III) ou sequência V/F onde um único advérbio ("somente", "exceto", "facultativamente") inverte o gabarito.',
      'Cobrança de classificações doutrinárias tradicionais/canônicas com troca de nomenclatura entre institutos vizinhos.',
    ],
  },
  VUNESP: {
    id: 'VUNESP',
    sigla: 'VUNESP',
    nome: 'Fundação VUNESP',
    formatoPadrao: 'Múltipla escolha (5 alternativas A–E)',
    focoPrincipal: 'Letra de lei estruturada + Doutrina clássica majoritária + Aplicação direta ao cargo',
    perfilMetodologico:
      'Enunciados objetivos, técnicos e bem delimitados; equilíbrio consistente entre letra fria da lei, súmulas consolidadas, doutrina majoritária clássica e situações-problema diretas vinculadas às atribuições práticas do cargo.',
    calibracaoTutor:
      'Conduz arguições claras, didáticas e estruturadas; reforça a conexão direta entre o preceito normativo expresso e sua aplicação prática imediata, sem sofismas, casuísmos extremos ou polêmicas doutrinárias minoritárias.',
    estiloEnunciado:
      'Enunciados limpos e diretos ("Assinale a alternativa correta a respeito de...", "Suponha que um servidor...") com alternativas equilibradas que testam leitura atenta do texto legal e das súmulas.',
    pegadinhasRecorrentes: [
      'Inversão entre conceitos pares clássicos (ex.: anulação vs. revogação; prescrição vs. decadência; tutela vs. autotutela).',
      'Cobrança exata de alíneas, incisos e parágrafos expressos da lei com troca de "independe" por "depende".',
      'Em Língua Portuguesa: regência verbal/nominal, crase, colocação pronominal e concordância segundo a norma-padrão estrita.',
    ],
  },
  CEBRASPE: {
    id: 'CEBRASPE',
    sigla: 'CEBRASPE',
    nome: 'CEBRASPE (Cespe)',
    formatoPadrao: 'Itens Certo / Errado (1 errada anula 1 certa) ou Múltipla escolha analítica',
    focoPrincipal: 'Julgamento binário de alta precisão + Exceções + Informativos STF/STJ + Gestão de risco',
    perfilMetodologico:
      'Predomínio de itens Certo/Errado com fator de correção (uma resposta em desacordo com o gabarito anula um item certo), forte cobrança de jurisprudência recente (informativos do STF e STJ), foco intenso nas exceções às regras gerais e afirmações restritivas, generalizantes ou extrapoladas.',
    calibracaoTutor:
      'Formula afirmações afiadas exigindo julgamento binário ("Certo ou Errado, e por quê?"); alerta constantemente para termos restritivos ("sempre", "nunca", "exclusivamente", "em nenhuma hipótese") vs. casos em que a própria lei é restritiva; treina tomada de decisão estratégica e controle de risco.',
    estiloEnunciado:
      'Afirmações assertivas contínuas contextualizadas em situação hipotética ou tese jurisprudencial ("Julgue o item a seguir: Situação hipotética... Assertiva..."), testando se o candidato percebe extrapolação ou omissão que torna o item errado ou incompleto.',
    pegadinhasRecorrentes: [
      'Uso de termos absolutos ("sempre", "jamais", "unicamente", "em qualquer caso") para invalidar regras que comportam exceção — OU uso legítimo de "exclusivamente" quando a própria CF/lei usa o termo, induzindo o candidato desavisado ao erro!',
      'Extrapolação sutil de tese de informativo do STF/STJ, ampliando o alcance da decisão para hipótese não abrangida pelo precedente.',
      'Afirmação parcialmente verdadeira cuja conclusão final inverte a causa ou a consequência jurídica.',
      'Reescritura de trechos em Língua Portuguesa que mantém a correção gramatical mas altera sutilmente o sentido original do texto (ou vice-versa).',
    ],
  },
  QUADRIX: {
    id: 'QUADRIX',
    sigla: 'Quadrix',
    nome: 'Instituto Quadrix',
    formatoPadrao: 'Híbrido: 120 itens Certo/Errado (com penalidade) ou Múltipla escolha (5 alternativas)',
    focoPrincipal: 'Legislação de Conselhos/Autarquias + Ética + Conceitos técnicos diretos + Volatilidade C/E e Múltipla',
    perfilMetodologico:
      'Estilo híbrido (ora provas de 120 itens Certo/Errado com anulação inspiradas no Cebraspe, ora múltipla escolha de 5 alternativas), forte ênfase em legislação específica de conselhos de fiscalização profissional/autarquias, decretos de ética, administração pública, atualidades e conceitos técnicos diretos.',
    calibracaoTutor:
      'Testa normas de fiscalização, regimento interno, código de ética e regulação específica do órgão/autarquia-alvo; alterna perguntas de formato Certo/Errado e múltipla escolha simulando a volatilidade característica da banca.',
    estiloEnunciado:
      'Alternância deliberada entre itens curtos de julgamento Certo/Errado (frequentemente cobrando literalidade e exceções de decretos/resoluções do conselho) e questões objetivas diretas de múltipla escolha.',
    pegadinhasRecorrentes: [
      'Troca de competências entre órgãos internos de conselhos/autarquias (Conselho Federal vs. Conselho Regional; Plenário vs. Diretoria).',
      'Prazos de recursos administrativos, sanções disciplinares (advertência, censura, suspensão, cassação) e prescrição em processos éticos.',
      'Itens Certo/Errado com inserção discreta de "não", "exceto" ou troca de "obrigatório" por "facultativo".',
    ],
  },
};

export const BANCA_LIST = Object.values(BANCAS_TUTOR);

export function resolveBancaId(raw = '') {
  const s = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
  if (!s) return 'CEBRASPE';
  if (s.includes('CEBRASPE') || s.includes('CESPE')) return 'CEBRASPE';
  if (s.includes('FGV') || s.includes('GETULIO')) return 'FGV';
  if (s.includes('FCC') || s.includes('CARLOS CHAGAS')) return 'FCC';
  if (s.includes('VUNESP')) return 'VUNESP';
  if (s.includes('FURB') || s.includes('BLUMENAU')) return 'FURB';
  if (s.includes('QUADRIX')) return 'QUADRIX';
  return BANCAS_TUTOR[s] ? s : 'CEBRASPE';
}

function buildTriadMatrix(bancaId, disciplina = '', topico = '') {
  const dNorm = String(disciplina || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const tNorm = String(topico || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  // Exemplo canônico e recortes por área disciplinar cruzados com a banca
  if (dNorm.includes('constitucional') && tNorm.includes('controle')) {
    const map = {
      CEBRASPE: 'Alta incidência (peso crítico): precedentes recentes do STF, controle difuso incidental, modulação de efeitos, legitimados universais vs. especiais (pertinência temática) e fungibilidade ADPF/ADI.',
      FCC: 'Alta incidência: literalidade dos arts. 97 e 102–103-B da CRFB/88, cláusula de reserva de plenário (Súmula Vinculante 10) e prazos/quóruns expressos das Leis nº 9.868/99 e nº 9.882/99.',
      FGV: 'Alta incidência: casos concretos de conflito federativo (norma estadual/municipal vs. parâmetro federal), parametricidade, inconstitucionalidade por arrastamento e efeitos de cautelar em ADI/ADC.',
      VUNESP: 'Incidência sólida: distinção estruturada entre legitimados do art. 103 da CF, cláusula de reserva de plenário e efeitos erga omnes vs. inter partes.',
      FURB: 'Incidência objetiva: simetria constitucional em representação de inconstitucionalidade estadual/lei orgânica e requisitos expressos das ações do controle concentrado.',
      QUADRIX: 'Incidência direta: legitimados ativos (art. 103 CF), diferença entre ADI, ADC, ADO e ADPF em itens C/E rápidos.',
    };
    return map[bancaId] || map.CEBRASPE;
  }

  if (dNorm.includes('portugues') || dNorm.includes('redacao')) {
    const map = {
      CEBRASPE: 'Peso altíssimo: reescritura de períodos (manutenção da correção gramatical vs. sentido original), pontuação vinculada à sintaxe, referentes pronominais e coesão textual.',
      FGV: 'Peso decisivo e alta seletividade: lógica argumentativa, tipologia textual, pressupostos e subentendidos, ambiguidade, valor semântico das conjunções/preposições e reescritura semântica.',
      FCC: 'Foco gramatical clássico: concordância verbal e nominal, regência, crase, colocação pronominal, transposição de voz ativa/passiva e correlação de tempos e modos verbais.',
      VUNESP: 'Cobrança limpa e previsível: interpretação fiel ao texto, crase, regência, concordância, conjunções e sentido próprio vs. figurado.',
      FURB: 'Cobrança gramatical e sintática direta: funções do "que" e do "se", análise sintática do período simples/composto, ortografia oficial e pontuação.',
      QUADRIX: 'Interpretação textual combinada com morfossintaxe aplicada ao texto: substituição vocabular, pontuação, crase e relações coesivas em itens C/E.',
    };
    return map[bancaId];
  }

  if (dNorm.includes('constitucional') || dNorm.includes('administrativo') || dNorm.includes('direito') || dNorm.includes('legislacao')) {
    const map = {
      CEBRASPE: 'Cruzamento intenso entre exceções legais, súmulas e informativos recentes do STF/STJ. Exija domínio das ressalvas e distinção entre entendimento pacificado e letra fria da lei.',
      FGV: 'Cobrança problematizada em narrativa prática (casos de servidores, licitações, atos administrativos ou conflitos de direitos fundamentais). Exija raciocínio principiológico e jurisprudencial.',
      FCC: 'Cobrança cirúrgica da letra seca da lei/Constituição (incisos, parágrafos, prazos, competências) somada às Súmulas Vinculantes e Súmulas do STJ.',
      VUNESP: 'Cobrança equilibrada dos artigos mais recorrentes da lei, requisitos/atributos doutrinários clássicos e súmulas consolidadas.',
      FURB: 'Cobrança objetiva dos dispositivos legais, estatutos/leis orgânicas e classificações doutrinárias tradicionais.',
      QUADRIX: 'Foco nos dispositivos expressos de decretos, leis específicas, ética pública e estrutura/competências de autarquias e conselhos.',
    };
    return map[bancaId];
  }

  if (dNorm.includes('informatica') || dNorm.includes('tecnologia') || dNorm.includes('dados') || dNorm.includes('ti')) {
    const map = {
      CEBRASPE: 'Itens técnicos assertivos sobre segurança da informação, redes, nuvem, banco de dados e sistemas operacionais, testando precisão conceitual e casos de contorno.',
      FGV: 'Cenários aplicados (planilhas com fórmulas aninhadas, SQL prático, engenharia de dados/segurança) exigindo dedução do resultado exato.',
      FCC: 'Conceitos técnicos precisos, atalhos/fórmulas, protocolos de rede e segurança com alternativas comparativas.',
      VUNESP: 'Foco prático em suítes de escritório (Excel/Word), Windows, correio eletrônico (CC/CCO), navegadores e ameaças virtuais.',
      FURB: 'Conceitos diretos de hardware/software, atalhos de teclado, fórmulas de planilha e segurança básica.',
      QUADRIX: 'Itens objetivos sobre navegadores, computação em nuvem, backup, malwares e ferramentas corporativas.',
    };
    return map[bancaId];
  }

  if (dNorm.includes('raciocinio') || dNorm.includes('logico') || dNorm.includes('matematica') || dNorm.includes('estatistica')) {
    const map = {
      CEBRASPE: 'Lógica proposicional (equivalências, negações de quantificadores, leis de De Morgan, validade de argumentos), análise combinatória e probabilidade com enunciados interpretativos.',
      FGV: 'Problemas não triviais de raciocínio lógico-quantitativo, contagem, probabilidade condicional, conjuntos e armadilhas de interpretação do comando.',
      FCC: 'Sequências lógicas, tabelas-verdade, equivalências da condicional, proporções e problemas estruturados.',
      VUNESP: 'Regra de três, porcentagem, razão/proporção, negação/equivalência lógica e problemas aritméticos diretos.',
      FURB: 'Proporcionalidade, porcentagem, conjuntos e lógica proposicional direta.',
      QUADRIX: 'Itens rápidos de tautologia/contradição, negação de proposições compostas, diagramas lógicos e probabilidade.',
    };
    return map[bancaId];
  }

  return `Na tríade ${bancaId} × ${disciplina || 'Disciplina'} × ${topico || 'Tópico'}, priorize rigorosamente o formato "${BANCAS_TUTOR[bancaId]?.formatoPadrao}" e explore os pontos de maior incidência e armadilhas típicas desta banca.`;
}

export function consultarPerfilBanca({ banca, disciplina = '', topico = '' } = {}) {
  const id = resolveBancaId(banca);
  const profile = BANCAS_TUTOR[id] || BANCAS_TUTOR.CEBRASPE;
  return {
    bancaId: profile.id,
    sigla: profile.sigla,
    nome: profile.nome,
    formatoPadrao: profile.formatoPadrao,
    focoPrincipal: profile.focoPrincipal,
    perfilMetodologico: profile.perfilMetodologico,
    calibracaoTutor: profile.calibracaoTutor,
    estiloEnunciado: profile.estiloEnunciado,
    pegadinhasRecorrentes: profile.pegadinhasRecorrentes,
    diretrizTriade: buildTriadMatrix(profile.id, disciplina, topico),
    disciplina: disciplina || 'Geral',
    topico: topico || 'Geral',
  };
}
