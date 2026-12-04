# Em Dia

App móvel de contas e recebimentos. O menu Início mostra o saldo previsto, os vencimentos e as parcelas que estão terminando. As dívidas ficam nas abas Dia 05, Dia 20 e Outras datas. Vencimentos até dia 05 aparecem na primeira aba com a data original.

## Publicação

1. Suba o conteúdo desta pasta em um repositório GitHub. Para publicar pelo GitHub Pages, abra **Settings → Pages**, selecione **Deploy from a branch**, a branch principal e **/docs**. Use a URL que aparece em Pages depois de publicar. O site disponibiliza apenas o código do app.
2. Em [Google Apps Script](https://script.google.com/), crie um projeto e cole o conteúdo de `apps-script/Code.gs`. Selecione a função **configurar**, clique em **Executar** e aguarde a execução. A chave aparece no registro de execução. Guarde-a.
3. No Apps Script, abra **Implantar → Nova implantação → App da Web**. Use **Executar como eu** e **Quem pode acessar: Qualquer pessoa**. Copie a URL terminada em `/exec`. A chave é exigida em todas as operações de leitura e gravação das contas. Os dados ficam nas propriedades privadas do script. Guarde a chave fora do GitHub.
4. No iPhone, abra o GitHub Pages pelo Safari e use **Compartilhar → Adicionar à Tela de Início**. Abra pelo ícone **Em Dia** e toque em ⚙. Informe a URL do Apps Script e a chave. Use **Importar dados** e selecione o arquivo pessoal `parcelas-dezembro-2026.json`. Importe apenas uma vez no app compartilhado. O arquivo pessoal fica fora do repositório.
5. Envie ao Netto o **link de acesso** disponível em ⚙. O link permite ler e alterar os lançamentos. Se o iPhone abrir o app instalado sem a conexão do Safari, abra ⚙ no app e preencha a mesma URL do Apps Script e a mesma chave.

As parcelas futuras mantêm o valor e o dia das parcelas dos prints. Edite ou exclua um lançamento tocando no nome. O círculo à esquerda registra o pagamento ou recebimento. Os avisos aparecem na tela inicial. A última cópia sincronizada pode ser consultada sem internet, e sincronizar os dados exige conexão.

O Apps Script registra versões para evitar que gravações simultâneas sobrescrevam alterações. Se a chave for compartilhada por engano, troque a propriedade `ACCESS_KEY` em **Configurações do projeto → Propriedades do script** e reconecte os aparelhos usando a nova chave.
