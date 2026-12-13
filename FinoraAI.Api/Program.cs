using FinoraAI.Api.Services;
using Scalar.AspNetCore;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers();
builder.Services.AddOpenApi();

const string FrontendCorsPolicy = "FinoraFrontendCors";
builder.Services.AddCors(options =>
{
	options.AddPolicy(FrontendCorsPolicy, policy =>
	{
		policy
				.WithOrigins(
						"http://localhost:5173",
						"https://localhost:5173"
				)
				.AllowAnyHeader()
				.AllowAnyMethod();
	});
});

builder.Services.AddHttpClient<InvoiceExtractorClient>(client =>
{
	var baseUrl = builder.Configuration["AiExtractor:BaseUrl"] ?? "http://localhost:18001";
	client.BaseAddress = new Uri(baseUrl);
	client.Timeout = TimeSpan.FromSeconds(300);
});

builder.Services.AddHttpClient<OdooJsonRpcService>(client =>
{
	var baseUrl = builder.Configuration["Odoo:Url"] ?? "http://localhost:18069";
	client.BaseAddress = new Uri(baseUrl);
	client.Timeout = TimeSpan.FromSeconds(300);
});

builder.Services.AddSingleton<AccountingRuleValidator>();
builder.Services.AddSingleton<PostgresInvoiceRepository>();

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
	app.MapOpenApi();
	app.MapScalarApiReference();
}

app.UseCors(FrontendCorsPolicy);

app.MapControllers();

app.Run();